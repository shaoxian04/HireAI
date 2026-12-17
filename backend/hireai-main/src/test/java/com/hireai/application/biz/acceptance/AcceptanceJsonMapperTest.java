package com.hireai.application.biz.acceptance;

import java.time.Instant;
import java.time.Duration;
import com.hireai.domain.biz.task.rejection.model.RejectionWindows;
import com.hireai.domain.biz.adjudication.model.ReworkPolicy;
import com.hireai.domain.biz.task.model.ReviewWindow;
import com.hireai.domain.biz.acceptance.contract.model.AcceptancePolicy;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import com.hireai.domain.biz.acceptance.contract.model.ParameterValue;
import com.hireai.domain.biz.acceptance.offer.model.Offer;
import com.hireai.domain.biz.acceptance.offer.model.OfferTerm;
import com.hireai.domain.biz.acceptance.offer.model.ParameterRange;
import com.hireai.domain.biz.acceptance.template.model.TemplateRef;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** Every parameter kind survives storage, in the documented V39 JSON shapes. */
class AcceptanceJsonMapperTest {

    private final AcceptanceJsonMapper mapper = new AcceptanceJsonMapper(new ObjectMapper());
    private final TemplateRef ref = new TemplateRef("demo_work", 2);

    @Test
    void aFreshReaderUsesThePersistedPolicyEvenWithDifferentConfiguredDefaults() {
        var policy = new AcceptancePolicy(60L, 120L, 180L, 0, new BigDecimal("0.02"), new BigDecimal("0.03"), true);
        String stored = mapper.toJson(new Contract(ref, Map.of()).withPolicy(policy));
        var restored = new AcceptanceJsonMapper(new ObjectMapper()).contractFromJson(stored);
        var changed = Duration.ofDays(3);
        var windows = new RejectionWindows(changed, changed).forContract(restored);
        assertThat(windows.responseDeadline(Instant.EPOCH)).isEqualTo(Instant.EPOCH.plusSeconds(120));
        assertThat(windows.decisionDeadline(Instant.EPOCH)).isEqualTo(Instant.EPOCH.plusSeconds(180));
        assertThat(new ReviewWindow(changed).forContract(restored).length()).isEqualTo(Duration.ofMinutes(1));
        assertThat(new ReworkPolicy(5).forContract(restored).allowsRework(1)).isFalse();
        assertThat(restored.policy()).isEqualTo(policy);
        assertThat(new ReviewWindow(changed).forContract(new Contract(ref, Map.of())).length()).isEqualTo(changed);
    }

    @Test
    void aContractOfEveryKindRoundTripsAsNaturalJson() {
        Contract contract = new Contract(ref, Map.of(
                "max_pages", new ParameterValue.Number(new BigDecimal("12")),
                "languages", new ParameterValue.TextSet(Set.of("fr", "en")),
                "tone", new ParameterValue.Text("formal"),
                "cite_sources", new ParameterValue.Flag(true)));

        String json = mapper.toJson(contract);

        assertThat(json).isEqualTo("{\"template\":\"demo_work\",\"version\":2,\"params\":{\"cite_sources\":true,"
                + "\"languages\":[\"en\",\"fr\"],\"max_pages\":12,\"tone\":\"formal\"}}");
        assertThat(mapper.contractFromJson(json)).isEqualTo(contract);
    }

    @Test
    void anExtractionRecordRoundTripsInItsMigrationShape() {
        var record = new com.hireai.domain.biz.acceptance.extraction.model.ExtractionRecord(ref,
                com.hireai.domain.biz.acceptance.extraction.enums.ExtractionStatus.EXTRACTED, java.util.List.of(
                        com.hireai.domain.biz.acceptance.extraction.model.ExtractedRequirement.mapped("At most 12 pages",
                                "PAGE_COUNT", Map.of("max_pages", new ParameterValue.Number(new BigDecimal("12")))),
                        com.hireai.domain.biz.acceptance.extraction.model.ExtractedRequirement.unmapped("Be witty",
                                "No automatic check fits it.")));

        String json = mapper.toJson(record);

        assertThat(json).isEqualTo("{\"template\":\"demo_work\",\"version\":2,\"status\":\"EXTRACTED\",\"requirements\":["
                + "{\"text\":\"At most 12 pages\",\"check\":\"PAGE_COUNT\",\"params\":{\"max_pages\":12}},"
                + "{\"text\":\"Be witty\",\"unmappedReason\":\"No automatic check fits it.\"}]}");
        assertThat(mapper.extractionFromJson(json)).isEqualTo(record);
    }

    @Test
    void anOfferOfEveryRangeKindRoundTripsAsTaggedObjects() {
        Offer offer = Offer.of(new OfferTerm(ref, Map.of(
                "max_pages", new ParameterRange.Bound(new BigDecimal("40")),
                "languages", new ParameterRange.OneOf(Set.of("en")),
                "tone", new ParameterRange.AnyValue(),
                "cite_sources", new ParameterRange.Flag(false))));

        String json = mapper.toJson(offer);

        assertThat(json).isEqualTo("{\"terms\":[{\"template\":\"demo_work\",\"version\":2,\"params\":{"
                + "\"cite_sources\":{\"acceptsTrue\":false},\"languages\":{\"oneOf\":[\"en\"]},"
                + "\"max_pages\":{\"bound\":40},\"tone\":{\"any\":true}}}]}");
        assertThat(mapper.offerFromJson(json)).isEqualTo(offer);
    }
}
