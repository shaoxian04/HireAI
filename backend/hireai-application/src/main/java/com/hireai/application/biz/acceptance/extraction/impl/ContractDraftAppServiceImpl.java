package com.hireai.application.biz.acceptance.extraction.impl;

import com.hireai.domain.biz.task.model.ExecutionGrace;
import com.hireai.domain.biz.task.model.ClientDeadline;
import com.hireai.domain.biz.acceptance.contract.model.ParameterValue;
import com.hireai.domain.biz.offering.agent.info.AgentCandidate;
import com.hireai.domain.biz.acceptance.aireview.model.AiReviewTerms;
import com.hireai.domain.biz.acceptance.aireview.model.AiReviewQuote;
import com.hireai.domain.biz.acceptance.extraction.model.RequirementPlan;
import com.hireai.domain.shared.model.Money;
import com.hireai.domain.biz.task.item.info.ItemInput;
import com.hireai.domain.biz.acceptance.engagement.model.EngagementModel;
import com.hireai.domain.biz.task.sampling.enums.InspectionLevel;
import com.hireai.domain.biz.offering.agent.model.AgentVersionModel;
import com.hireai.utility.result.ResultCode;
import com.hireai.utility.exception.DomainException;
import com.hireai.domain.biz.acceptance.template.model.TemplateRef;
import com.hireai.domain.biz.acceptance.aireview.model.AiReviewPolicy;
import com.hireai.application.biz.acceptance.source.SourceSnapshotAppService;
import com.hireai.application.biz.acceptance.engagement.EngagementAppService;
import com.hireai.domain.biz.acceptance.coverage.service.OfferCoverageDomainService;
import com.hireai.domain.biz.offering.category.repository.CategoryRepository;
import com.hireai.domain.biz.offering.storefront.repository.StorefrontRepository;
import com.hireai.domain.biz.offering.agent.repository.AgentRepository;
import com.hireai.application.biz.acceptance.extraction.ExtractionRateLimiter;
import com.hireai.application.biz.acceptance.extraction.DraftPlan;
import com.hireai.application.biz.acceptance.extraction.PlanInput;
import com.hireai.application.biz.acceptance.TemplateReadAppService;
import com.hireai.application.biz.acceptance.extraction.ContractDraftAppService;
import com.hireai.application.port.extraction.ExtractionUnavailableException;
import com.hireai.application.port.extraction.RequirementExtractorPort;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import com.hireai.domain.biz.acceptance.extraction.service.RequirementExtractionDomainService;
import com.hireai.domain.biz.acceptance.template.model.TemplateModel;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.*;
import java.time.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;

@Service
@RequiredArgsConstructor
public class ContractDraftAppServiceImpl implements ContractDraftAppService {
    private final TemplateReadAppService templates;
    private final RequirementExtractorPort extractor;
    private final RequirementExtractionDomainService vetting;
    private final ExtractionRateLimiter limiter;
    private final PolicyDefaults defaults;
    private final AgentRepository agents;
    private final StorefrontRepository storefronts;
    private final CategoryRepository categories;
    private final OfferCoverageDomainService coverage;
    private final EngagementAppService engagements;
    private final SourceSnapshotAppService sources;
    private final AiReviewPolicy pricing;
    private final Clock clock;
    private final ExecutionGrace grace;

    @Value("${hireai.extraction.plan-ttl:PT10M}")
    private Duration ttl;

    private record Context(UUID owner, boolean machine, String text, String category, UUID version,
                           UUID engagement, boolean documents, List<TemplateRef> choices) {}
    private record Analysis(RequirementExtractorPort.Interpretation reply, Instant expires) {}
    private record Snapshot(PlanInput input, DraftPlan plan, Analysis analysis, boolean fromSearch) {}
    private final Map<Context, Analysis> analyses = new ConcurrentHashMap<>();
    private final Map<UUID, Snapshot> plans = new ConcurrentHashMap<>();

    // The snapshots can contain client text. Limit retention even when traffic goes idle.
    @org.springframework.scheduling.annotation.Scheduled(fixedDelayString = "PT1M")
    public void expire() {
        Instant now = clock.instant();
        plans.values().removeIf(s -> !now.isBefore(s.plan.expiresAt()));
        analyses.values().removeIf(a -> !now.isBefore(a.expires));
    }

    private DomainException stale() {
        return new DomainException(ResultCode.STALE_PLAN, "The plan expired or its terms changed. Refresh it before booking.");
    }

    private Snapshot lookup(UUID id, PlanInput input) {
        Snapshot saved = plans.get(id);
        if (saved == null || !clock.instant().isBefore(saved.plan.expiresAt())
                || !saved.input.sameBrief(input)) throw stale();
        return saved;
    }

    @Override
    public DraftPlan preview(UUID id, PlanInput input) {
        Snapshot saved = lookup(id, input);
        if (saved.input.agentId() != null || !Objects.equals(input.budget(), saved.input.budget())) throw stale();
        saved.plan.requireReady();
        templates.requireValid(saved.plan.contract());
        return saved.plan;
    }

    private Analysis analyze(Context context, List<TemplateModel> choices) {
        return analyses.compute(context, (key, existing) -> {
            if (existing != null && clock.instant().isBefore(existing.expires)) return existing;
            limiter.acquire(context.owner);
            try {
                var result = extractor.interpret(choices, context.text);
                if ("AMBIGUOUS".equals(result.selection())) {
                    throw new DomainException(ResultCode.AMBIGUOUS_TEMPLATE,
                            "Specify the deliverable or choose an output type: " +
                                    String.join(", ", choices.stream().map(TemplateModel::title).toList()));
                }
                if ("UNSUPPORTED".equals(result.selection())) throw unsupported("requested deliverable");
                if (choices.stream().noneMatch(t -> t.ref().toString().equals(result.selection()))
                        || result.requirements().size() > RequirementExtractionDomainService.MAX_REQUIREMENTS) {
                    throw new ExtractionUnavailableException("Invalid selection or requirement count");
                }
                return new Analysis(result, clock.instant().plus(ttl));
            } catch (DomainException e) {
                throw e;
            } catch (RuntimeException e) {
                throw new DomainException(ResultCode.EXTRACTION_UNAVAILABLE,
                        "Could not interpret your brief. Retry planning. No credits were frozen.");
            }
        });
    }

    private static DomainException unsupported(String message) {
        return new DomainException(ResultCode.UNSUPPORTED_TERMS,
                "Offer does not cover " + message + ". Edit the terms or choose another Agent.");
    }

    private AgentVersionModel version(PlanInput input) {
        if (input.agentId() == null) return null;
        var agent = agents.findById(input.agentId()).filter(a -> a.isActive()
                && storefronts.findByAgentId(a.id()).map(s -> s.listed()).orElse(false))
                .orElseThrow(() -> new DomainException(ResultCode.NOT_FOUND, "Agent not found"));
        var version = agent.currentVersion();
        try {
            templates.requireValid(version.defaultContract());
        } catch (DomainException e) {
            if (!e.getMessage().contains("schema")) throw e;
            throw new DomainException(ResultCode.VALIDATION_ERROR,
                    "This Agent's output schema is not a valid JSON Schema. Its Builder needs to fix the schema.");
        }
        version.taskCategoryFor(input.category());
        if (input.budget() != null) version.assertAffordable(input.budget());
        if (input.deadline() != null) {
            Instant now = clock.instant();
            ClientDeadline.after(now, input.deadline()).requireAdmits(version.maxExecutionSeconds(), now, grace);
        }
        if (input.inspection() != null) InspectionLevel.chosen(input.inspection(), version.offer().inspectionCeiling());
        return version;
    }

    private EngagementModel engagement(PlanInput input, List<UUID> documents) {
        if (input.engagementId() == null && documents.isEmpty()) return null;
        if (input.agentId() == null || input.engagementId() == null) {
            throw new DomainException(ResultCode.VALIDATION_ERROR,
                    "items: documents can be sent only under an Engagement with an Agent you chose");
        }
        var agreement = engagements.getForClient(input.engagementId(), input.owner());
        agreement.requireActive();
        agreement.requireAgent(input.agentId());
        if (!documents.isEmpty()) sources.attachForBooking(agreement, documents);
        return agreement;
    }

    @Override
    public DraftPlan plan(PlanInput input, boolean submitting) {
        var options = input.options();
        Snapshot saved = options.planId() == null ? null : lookup(options.planId(), input);
        boolean binding = saved != null && saved.input.agentId() == null && input.agentId() != null;
        if (saved != null && !binding && (!Objects.equals(input.agentId(), saved.input.agentId())
                || !Objects.equals(input.budget(), saved.input.budget()))) throw stale();
        if (input.inspection() != null && input.items().isEmpty())
            throw new DomainException(ResultCode.VALIDATION_ERROR, "inspectionLevel requires Items");
        if (input.category() != null) categories.load().requireKnown(input.category());
        var version = version(input);
        if (saved != null && !binding && version != null && !version.id().equals(saved.plan.versionId())) throw stale();
        if (binding && (input.budget() == null || version.pricing().price().compareTo(input.budget().value()) != 0)) throw stale();

        var docs = input.items().stream().filter(ItemInput::hasSource).map(ItemInput::sourceSnapshotId).distinct().toList();
        var engagement = engagement(input, docs);
        Contract variant = engagement != null && engagement.agentAccepted(engagement.templateVariant())
                ? engagement.templateVariant() : null;
        var review = options.review();
        if (review != null && !input.items().isEmpty())
            throw new DomainException(ResultCode.REVIEW_REFUSED, "AI Review is not offered on a Task with Items");
        Contract fixed = input.explicit();
        var policy = defaults.resolve(fixed == null ? null : fixed.policy());
        if (fixed != null && variant == null) {
            Contract requested = fixed.withPolicy(policy);
            var candidates = version == null && input.category() != null && input.budget() != null
                    ? agents.findActiveCandidates(input.category(), input.budget().value()) : List.<AgentCandidate>of();
            fixed = templates.resolveNew(requested, t -> version != null
                    ? coverage.coverage(t.template(), t.contract(), version.offer()).covered()
                    : candidates.stream().anyMatch(c -> coverage.coverage(t.template(), t.contract(), c.offer()).covered()))
                    .terms().contract();
        }
        if (fixed != null) templates.requireValid(fixed);
        if (options.template() != null && (fixed != null || input.hint() != null))
            throw new DomainException(ResultCode.VALIDATION_ERROR, "Give template or outputSpec or contract");
        TemplateRef lock = fixed != null ? fixed.template() : options.template() != null
                ? templates.current(options.template()).ref() : input.hint() != null
                ? input.hint().toContract().template() : null;
        if (input.hint() != null) {
            var hint = input.hint().toContract();
            templates.requireValid(hint);
            if (fixed != null && (!templates.get(lock).outputShape().name().equals(input.hint().format().name())
                    || !fixed.params().entrySet().containsAll(hint.params().entrySet())))
                throw new DomainException(ResultCode.VALIDATION_ERROR, "outputSpec conflicts with contract");
        }
        Contract preferred = variant != null ? variant : version == null ? null : version.defaultContract();
        var lifecycle = templates.lifecycles();
        var choices = templates.list().stream().filter(t -> lifecycle.get(t.ref()).takesNewContracts())
                .filter(t -> lock == null ? lifecycle.get(t.ref()).current() || version != null : lock.equals(t.ref()))
                .filter(t -> version == null || version.offer().terms().stream().anyMatch(o -> o.template().equals(t.ref()))
                        || variant != null && variant.template().equals(t.ref()))
                .sorted(Comparator.comparingInt(t -> preferred != null && t.ref().equals(preferred.template()) ? 0
                        : t.ref().key().equals("text_basic") ? 1 : 2)).toList();
        if (choices.isEmpty()) throw new DomainException(ResultCode.UNSUPPORTED_TERMS,
                "This Agent does not offer Template " + lock + ". Choose another Agent or edit your terms.");
        String brief = taskText(input.title(), input.description(), input.hint() == null ? null : input.hint().acceptanceCriteria());
        Context context = new Context(input.owner(), input.machine(), brief, input.category(),
                version == null ? null : version.id(), input.engagementId(), !docs.isEmpty(),
                choices.stream().map(TemplateModel::ref).toList());
        Analysis analysis = saved == null ? analyze(context, choices) : saved.analysis;
        TemplateModel template = choices.stream().filter(t -> t.ref().toString().equals(analysis.reply.selection()))
                .findFirst().orElseThrow(this::stale);
        Contract baseline = new Contract(template.ref(), Map.of());
        boolean fromSearch = binding || saved != null && saved.fromSearch;
        if (fixed == null && !fromSearch && preferred != null && preferred.template().equals(template.ref())) baseline = preferred;
        if (fixed == null && input.hint() != null && !input.hint().toContract().params().isEmpty()) fixed = input.hint().toContract();
        boolean fill = input.explicit() == null || options.fillUnset();
        String origin = lock != null ? "EXPLICIT" : binding ? saved.plan.extraction().selectionOrigin()
                : variant != null && template.ref().equals(variant.template()) ? "ENGAGEMENT" : "INFERRED";
        boolean reviewable = input.items().isEmpty();
        var media = fixed == null ? baseline.params().get("media_types") : fixed.params().get("media_types");
        if (media instanceof ParameterValue.TextSet types && types.values().contains("application/zip")) reviewable = false;
        RequirementPlan result = RequirementPlan.build(template, origin, baseline, fixed, fill, options.removed(),
                input.machine(), review, analysis.reply.requirements(), vetting, templates::requireValid, reviewable);
        Contract terms = result.contract().withPolicy(policy);
        if (version != null) {
            var match = coverage.coverage(template, terms, version.offer());
            if (policy.customized() && !version.offer().acceptsPolicyOverrides()) throw unsupported("policy");
            if (!match.covered() && !(engagement != null && engagement.agentAccepted(terms)))
                throw unsupported(match.templateOffered() ? "the Contract's " + String.join(", ", match.blockingParameters())
                        : "Template " + template.ref());
        }
        Money price = version == null ? input.budget() : Money.of(version.pricing().price());
        AiReviewQuote quote = price == null ? null : pricing.quote(template.outputShape(), terms,
                review == null ? result.suggestions().size() : result.criteria().size(), price,
                version == null || version.offer().acceptsAiReview());
        String refusal = null;
        if (review != null) {
            if (!reviewable) refusal = "AI Review cannot examine this format.";
            else if (quote == null) refusal = "Provide a budget to price AI Review.";
            else if (!quote.available()) refusal = quote.reason();
            else if (review.maxFee() != null && quote.fee().value().compareTo(review.maxFee()) > 0)
                refusal = "AI Review exceeds your authorized maximum fee.";
            else if (submitting && input.machine() && saved == null && review.automatic() && review.maxFee() == null)
                refusal = "Automatic AI Review requires maxFee or an authorized planId.";
            else terms = terms.withAiReview(new AiReviewTerms(result.criteria(), quote.fee()));
        }
        if (refusal != null && submitting) throw new DomainException(ResultCode.REVIEW_REFUSED, refusal);
        if (saved != null && (!terms.equals(saved.plan.contract()) ||
                !binding && !Objects.equals(saved.plan.quote(), quote))) throw stale();
        var record = refusal == null ? result.record() : result.withoutReview(input.machine(), refusal);
        var plan = new DraftPlan(UUID.randomUUID(), analysis.expires, terms, record, result.conflicts(),
                result.suggestions(), quote, refusal, templates.fallbackOf(terms).orElse(null),
                version == null ? null : version.id());
        if (submitting) plan.requireReady();
        else plans.put(plan.planId(), new Snapshot(input, plan, analysis, fromSearch));
        return plan;
    }

    private static String taskText(String title, String description, String acceptanceCriteria) {
        StringBuilder text = new StringBuilder();
        if (title != null && !title.isBlank()) {
            text.append("Title: ").append(title.strip()).append("\n\n");
        }
        if (description != null && !description.isBlank()) {
            text.append(description.strip()).append("\n\n");
        }
        if (acceptanceCriteria != null && !acceptanceCriteria.isBlank()) {
            text.append("Acceptance criteria: ").append(acceptanceCriteria.strip());
        }
        // Do not forward platform source links or access credentials embedded in a pasted brief.
        return text.toString().strip()
                .replaceAll("(?i)https?://\\S*(?:/source-links/|[?&](?:token|sig|signature|x-amz-signature)=)\\S+",
                        "[private link]")
                .replaceAll("(?i)\\b(?:hk_live_|agsec_|sk-)[A-Za-z0-9_-]{12,}|Bearer\\s+\\S+", "[credential]");
    }
}
