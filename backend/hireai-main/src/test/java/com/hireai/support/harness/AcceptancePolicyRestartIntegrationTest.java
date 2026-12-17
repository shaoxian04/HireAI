package com.hireai.support.harness;

import com.fasterxml.jackson.databind.JsonNode;
import com.hireai.HireAiApplication;
import com.hireai.support.agent.AgentCallback;
import com.hireai.support.agent.FakeAgent;
import com.hireai.support.agent.FakeAgentReply;
import com.hireai.support.extraction.FakeExtractionProvider;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestTemplate;

import java.time.Duration;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/** Stop the whole app, keep the database and broker and change the deployment's defaults. */
class AcceptancePolicyRestartIntegrationTest {
    private static final UUID CLIENT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private final RestTemplate http = new RestTemplate();

    @Test
    void pendingReviewSurvivesRestartButNewOrdersUseNewTerms() {
        assumeTrue(HarnessContainers.dockerAvailable());
        String name = "restart_" + UUID.randomUUID().toString().replace("-", "");
        String database = HarnessContainers.newDatabase(name);
        String host = HarnessContainers.newVirtualHost(name);
        int port = HarnessContainers.freePort();
        String tasks = "http://localhost:" + port + "/api/tasks";
        UUID agent = UUID.randomUUID();
        UUID version = UUID.randomUUID();
        var request = Map.of("title", "Short greeting", "description", "Write a greeting",
                "budget", 10, "agentId", agent);
        FakeExtractionProvider.shared().reset();
        try (FakeAgent fake = FakeAgent.start().replyWith(FakeAgentReply.accepted().withCallback(
                AgentCallback.completed().afterReply(Duration.ofMillis(200))))) {
            String id;
            JsonNode frozen;
            JsonNode deadline;
            try (var first = boot(database, host, port, false)) {
                JdbcTemplate jdbc = first.getBean(JdbcTemplate.class);
                jdbc.update("INSERT INTO wallets(id,user_id,available_balance,escrow_balance) VALUES(?,?,500,0) "
                        + "ON CONFLICT(user_id) DO UPDATE SET available_balance=500", UUID.randomUUID(), CLIENT);
                jdbc.update("INSERT INTO agents(id,owner_id,name,status,current_version_id,signing_secret) "
                        + "VALUES(?, '00000000-0000-0000-0000-000000000011','Restart Agent','ACTIVE',?,?)",
                        agent, version, fake.signingSecret());
                jdbc.update("INSERT INTO agent_profiles(agent_id,is_listed) VALUES(?,true)", agent);
                String terms = "{\"template\":\"text_basic\",\"version\":1,\"params\":{}}";
                jdbc.update("INSERT INTO agent_versions(id,agent_id,version_number,default_contract,offer,"
                        + "capability_categories,webhook_url,max_execution_seconds,price) "
                        + "VALUES(?,?,1,?::jsonb,?::jsonb,ARRAY['summarisation'],?,60,10)", version, agent,
                        terms, "{\"terms\":[" + terms + "]}", fake.webhookUrl());
                JsonNode submitted = http.postForObject(tasks + "/direct", request, JsonNode.class);
                id = submitted.at("/data/id").asText();
                frozen = submitted.at("/data/contract/policy");
                assertThat(frozen.path("reviewSeconds").asLong()).isEqualTo(7200);
                await().atMost(Duration.ofSeconds(15)).untilAsserted(() ->
                        assertThat(read(tasks, id).path("status").asText()).isEqualTo("PENDING_REVIEW"));
                deadline = read(tasks, id).path("reviewDeadline");
                assertThat(deadline.isTextual()).isTrue();
            }
            try (var second = boot(database, host, port, true)) {
                var pending = read(tasks, id);
                assertThat(pending.at("/contract/policy")).isEqualTo(frozen);
                assertThat(pending.path("reviewDeadline")).isEqualTo(deadline);
                http.postForObject(tasks + "/" + id + "/reject",
                        Map.of("reasonCategory", "A_MISMATCH", "reason", "Missing greeting"), JsonNode.class);
                var jdbc = second.getBean(JdbcTemplate.class);
                assertThat(jdbc.queryForObject("SELECT extract(epoch from response_deadline - rejected_at)::int "
                        + "FROM task_rejections WHERE task_id=?::uuid", Integer.class, id)).isEqualTo(3600);
                var fresh = http.postForObject(tasks + "/direct", request, JsonNode.class).at("/data/contract/policy");
                assertThat(fresh.path("reviewSeconds").asLong()).isEqualTo(10800);
                assertThat(fresh.path("maxReworks").asInt()).isEqualTo(0);
                assertThat(fresh.path("reviewCap").decimalValue()).isEqualByComparingTo("0.04");
                assertThat(frozen.path("reviewCap").decimalValue()).isEqualByComparingTo("0.10");
            }
        }
    }

    private JsonNode read(String tasks, String id) {
        return http.getForObject(tasks + "/" + id, JsonNode.class).path("data");
    }

    private ConfigurableApplicationContext boot(String database, String host, int port, boolean changed) {
        var postgres = HarnessContainers.postgres();
        var rabbit = HarnessContainers.rabbit();
        return new SpringApplicationBuilder(HireAiApplication.class).profiles("test").run(
                "--spring.datasource.url=" + database, "--spring.datasource.username=" + postgres.getUsername(),
                "--spring.datasource.password=" + postgres.getPassword(), "--server.port=" + port,
                "--spring.rabbitmq.host=" + rabbit.getHost(), "--spring.rabbitmq.port=" + rabbit.getAmqpPort(),
                "--spring.rabbitmq.username=" + rabbit.getAdminUsername(),
                "--spring.rabbitmq.password=" + rabbit.getAdminPassword(), "--spring.rabbitmq.virtual-host=" + host,
                "--hireai.platform.public-base-url=http://localhost:" + port,
                "--hireai.dispatch.allow-insecure-localhost=true",
                "--hireai.dispatch.token-secret=" + WholeAppIntegrationTest.DISPATCH_TOKEN_SECRET,
                "--hireai.review.window=" + (changed ? "PT3H" : "PT2H"),
                "--hireai.rejection.agent-response-window=" + (changed ? "PT5H" : "PT1H"),
                "--hireai.rejection.client-decision-window=" + (changed ? "PT4H" : "PT2H"),
                "--hireai.acceptance.max-reworks=" + (changed ? "0" : "2"),
                "--hireai.arbitration.fee-cap-share=" + (changed ? "0.03" : "0.15"),
                "--hireai.ai-review.max-fee-share=" + (changed ? "0.04" : "0.10"));
    }
}
