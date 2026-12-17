package com.hireai.acceptance;

import java.io.ByteArrayOutputStream;
import javax.imageio.ImageIO;
import java.awt.RenderingHints;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.image.BufferedImage;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.DynamicPropertyRegistry;
import com.hireai.support.delivery.TestTls;
import com.hireai.support.delivery.FakeFileHost;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.hireai.support.agent.*;
import com.hireai.support.extraction.FakeExtractionProvider;
import com.hireai.support.harness.WholeAppIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import java.time.Duration;
import java.util.UUID;
import java.nio.file.*;

/** Opt-in local QA server. Run with -Dtest=PlanningChromeHarness -Dhireai.qa.dir=... */
@ActiveProfiles(inheritProfiles = false)
@TestPropertySource(properties = {"hireai.extraction.rate-limit.max-calls=500", "hireai.extraction.plan-ttl=PT3M",
        "logging.level.com.hireai.infrastructure.client.OpenAiRequirementExtractor=DEBUG",
        "logging.level.com.hireai.infrastructure.client.OpenAiReviewerClient=DEBUG"})
class PlanningChromeHarness extends WholeAppIntegrationTest {
    private final ObjectMapper json = new ObjectMapper();

    private static final boolean LIVE = Boolean.getBoolean("hireai.qa.live");

    /** Only this opt-in harness can select the real beans. The test suite stays offline. */
    @TestConfiguration(proxyBeanMethods = false)
    static class Providers {
        @Bean
        static BeanFactoryPostProcessor chooseProviders() {
            return factory -> {
                if (!LIVE) return;
                for (String bean : java.util.List.of("testRequirementExtractorPort", "testAiReviewerPort", "testEmbeddingPort"))
                    factory.getBeanDefinition(bean).setPrimary(false);
                for (String bean : java.util.List.of("requirementExtractorPort", "aiReviewerPort", "embeddingPort"))
                    factory.getBeanDefinition(bean).setPrimary(true);
            };
        }
    }

    @DynamicPropertySource
    static void liveConfig(DynamicPropertyRegistry properties) {
        if (!LIVE) return;
        String key = System.getenv("HIREAI_LIVE_QA_KEY");
        if (key == null || key.isBlank()) throw new IllegalStateException("Set HIREAI_LIVE_QA_KEY for live QA");
        for (String service : java.util.List.of("extraction", "ai-review", "embedding")) {
            properties.add("hireai." + service + ".api-key", () -> key);
            properties.add("hireai." + service + ".base-url", () -> "https://api.openai.com/v1");
        }
        properties.add("hireai.delivery.trust-store", () -> TestTls.trustStore().toString());
        properties.add("hireai.delivery.trust-store-password", () -> TestTls.PASSWORD);

    }

    @Test
    void serve() throws Exception {
        Path dir = Path.of(System.getProperty("hireai.qa.dir"));
        if (!LIVE) FakeExtractionProvider.shared().answering(r -> {
            if (r.userMessage().contains("Retry demo")) return "invalid";
            if (r.userMessage().contains("1024")) return """
                {"selection":"image_generation@1","requirements":[
                {"text":"1024 × 1024","check":"IMAGE_DIMENSIONS","params":{"width":1024,"height":1024}},
                {"text":"Coffee cup","check":"SEMANTIC","params":{}},
                {"text":"Minimalist composition","check":"SEMANTIC","params":{}}]}""";
            if (r.userMessage().toLowerCase().contains("invoice")) return """
                {"selection":"ap_invoice_extraction@1","requirements":[]}""";
            if (r.userMessage().contains("500")) return """
                {"selection":"text_basic@1","requirements":[
                {"text":"Under 500 characters","check":"TEXT_MAX_LENGTH","params":{"max_length":499}},
                {"text":"Use a warm tone","check":"SEMANTIC","params":{}},
                {"text":"Guarantee one million views next month","check":"UNVERIFIABLE","params":{}}]}""";
            return """
                {"selection":"text_basic@1","requirements":[{"text":"Use a warm tone","check":"SEMANTIC","params":{}}]}""";
        });
        UUID text = seed("Cedar Writing", "text_basic", "summarisation", """
                {"max_length":{"bound":50},"min_length":{"bound":1000}}""");
        UUID invoices = seed("Acme Invoices", "ap_invoice_extraction", "document-extraction", """
                {"expectation":{"any":true}}""");
        try (var files = LIVE ? FakeFileHost.start() : null) {
            if (LIVE) {
                files.serve("/cup.png", cup(), "image/png");
                var image = fakeAgent().replyWith(FakeAgentReply.accepted().withCallback(AgentCallback.custom(order ->
                        CallbackRequest.post(order.callbackUrl())
                                .header("Authorization", "Bearer " + order.bearerToken())
                                .body(json.createObjectNode().put("taskId", order.taskId()).put("agentStatus", "COMPLETED")
                                        .put("resultPayloadJson", "{}").put("resultUrl", files.url("/cup.png")).toString()))
                        .afterReply(Duration.ofMillis(500))));
                UUID imageId = register("Minimalist coffee cup illustration PNG image generation", "image_generation",
                        "image", """
                        {"width":{"bound":2048},"height":{"bound":2048},"formats":{"oneOf":["image/png"]}}""", image);
                Files.writeString(dir.resolve("image.txt"), imageId.toString());
            }
            Files.writeString(dir.resolve("server.txt"), platformUrl("") + "\n" + text + "\n" + invoices);
            for (int i = 0; i < 2700 && !Files.exists(dir.resolve("stop")); i++) Thread.sleep(1000);
        }
    }

    /** Known pixels for a review that can be checked independently of the model. */
    private static byte[] cup() throws Exception {
        var image = new BufferedImage(1024, 1024, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, 1024, 1024);
            g.setColor(new Color(0x233953));
            g.setStroke(new BasicStroke(32, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            g.drawOval(596, 423, 178, 182);
            g.fillRoundRect(282, 368, 390, 336, 165, 165);
            g.fillRect(282, 373, 390, 145);
            g.drawLine(243, 729, 711, 729);
            g.fillOval(282, 337, 390, 85);
            g.setColor(new Color(0x9a5a33));
            g.fillOval(300, 349, 354, 58);
            g.setColor(new Color(0x999999));
            g.setStroke(new BasicStroke(16, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            for (int x : new int[]{419, 477, 535}) g.drawArc(x, 205, 30, 85, 90, 170);
        } finally {
            g.dispose();
        }
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        return bytes.toByteArray();
    }

    private UUID seed(String name, String template, String category, String ranges) {
        FakeAgent agent = fakeAgent().replyWith(FakeAgentReply.accepted().withCallback(AgentCallback.custom(order -> {
            var result = json.createObjectNode().put("taskId", order.taskId()).put("agentStatus", "COMPLETED");
            if (order.json().path("items").isArray() && !order.json().path("items").isEmpty()) {
                var items = result.putArray("items");
                for (var item : order.json().get("items")) {
                    int number = item.path("itemNo").asInt();
                    items.addObject().put("itemNo", number).put("agentStatus", "COMPLETED").put("resultPayloadJson",
                            template.startsWith("ap_") ? invoiceJson("INV-" + number, "144.00") : "Welcome, reader!");
                }
            } else result.put("resultPayloadJson", "Welcome, reader! We’re glad to have you here.");
            return CallbackRequest.post(order.callbackUrl()).header("Authorization", "Bearer " + order.bearerToken())
                    .body(result.toString());
        }).afterReply(Duration.ofMillis(500))));
        return register(name, template, category, ranges, agent);
    }

    private UUID register(String name, String template, String category, String ranges, FakeAgent agent) {
        UUID id = UUID.randomUUID();
        UUID version = UUID.randomUUID();
        jdbc.update("INSERT INTO agents(id,owner_id,name,status,current_version_id,reputation_score) "
                + "VALUES (?, '00000000-0000-0000-0000-000000000011', ?, 'ACTIVE', ?, 85)", id, name, version);
        jdbc.update("INSERT INTO agent_profiles(agent_id,is_listed) VALUES (?,true)", id);
        String base = "{\"template\":\"" + template + "\",\"version\":1,\"params\":";
        jdbc.update("INSERT INTO agent_versions(id,agent_id,version_number,default_contract,offer,capability_categories,"
                + " webhook_url,max_execution_seconds,price) VALUES(?,?,1,?::jsonb,?::jsonb,?,?,60,10)", version,id,
                base + "{}}", "{\"acceptsAiReview\":true,\"acceptsPolicyOverrides\":true,\"terms\":["
                        + base + ranges + "}]}", new String[]{category}, agent.webhookUrl());
        shareSigningSecret(agent);
        return id;
    }

    private static String invoiceJson(String number, String grandTotal) {
        return "{\"supplier_name\":\"Acme Supplies Ltd\",\"supplier_tax_id\":\"GB 123 4567 89\","
                + "\"invoice_number\":\"" + number + "\",\"invoice_date\":\"2026-11-02\",\"currency\":\"GBP\","
                + "\"po_number\":\"PO-77\",\"line_items\":[{\"description\":\"Widgets\",\"quantity\":2,"
                + "\"unit_price\":50.00,\"amount\":100.00},{\"description\":\"Delivery\",\"quantity\":1,"
                + "\"unit_price\":20.00,\"amount\":20.00}],\"subtotal\":120.00,\"tax_rate\":20,"
                + "\"tax_total\":24.00,\"grand_total\":" + grandTotal + "}";
    }

}
