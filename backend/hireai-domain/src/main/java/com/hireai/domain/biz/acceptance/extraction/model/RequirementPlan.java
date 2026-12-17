package com.hireai.domain.biz.acceptance.extraction.model;

import com.hireai.utility.result.ResultCode;
import com.hireai.utility.exception.DomainException;
import com.hireai.domain.biz.acceptance.extraction.enums.ExtractionStatus;
import com.hireai.domain.biz.acceptance.check.service.CheckLibrary;
import com.hireai.domain.biz.acceptance.extraction.service.RequirementExtractionDomainService;
import com.hireai.domain.biz.acceptance.contract.model.ParameterValue;
import com.hireai.domain.biz.acceptance.template.model.TemplateModel;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import java.util.*;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Reconcile only vetted proposals. The explanation cannot alter an effective check or move money. */
public record RequirementPlan(Contract contract, ExtractionRecord record, List<String> conflicts,
                              List<String> criteria, List<String> suggestions) {
    /** A refused quote must never show prospective AI checks as purchased coverage. */
    public ExtractionRecord withoutReview(boolean machine, String reason) {
        var requirements = record.requirements().stream().map(row -> {
            var detail = row.detail();
            if (!"AI_REVIEW".equals(detail.method())) return row;
            return new ExtractedRequirement(row.text(), null, Map.of(), reason,
                    new ExtractedRequirement.CoverageDetail(detail.id(), detail.classification(),
                            machine ? "UNVERIFIED" : "CLIENT_REVIEW", detail.origin(), "PROPOSED",
                            detail.criterion(), null));
        }).toList();
        return new ExtractionRecord(record.template(), record.status(), requirements,
                record.formatVersion(), record.selectionOrigin());
    }

    public record Review(boolean automatic, List<String> criteria, Set<String> excluded,
                         Map<String, String> edits, java.math.BigDecimal maxFee) {
        public Review {
            criteria = criteria == null ? List.of() : List.copyOf(criteria);
            excluded = excluded == null ? Set.of() : Collections.unmodifiableSet(new TreeSet<>(excluded));
            edits = edits == null ? Map.of() : Collections.unmodifiableMap(new TreeMap<>(edits));
        }
    }

    private static final Pattern EXTERNAL = Pattern.compile(
            "(?i)future|next (month|year|week)|million views|guarantee|independent(ly)? verif|check online|下个月|保证.*播放");
    private static final Pattern SOURCE = Pattern.compile("(?i)accurate translation|translation accuracy|faithful translation|matches the source");
    private static final Pattern STRICT = Pattern.compile("(?i)(?:under|less than|fewer than|below)\\s+(\\d+)\\s+(?:chars|characters)\\b");

    private static void requireObservable(String criterion) {
        if (EXTERNAL.matcher(criterion).find() || SOURCE.matcher(criterion).find()) {
            throw new DomainException(ResultCode.REVIEW_REFUSED,
                    "This criterion needs evidence beyond the deliverable and brief. Edit it or remove it.");
        }
    }

    private static String display(ParameterValue value) {
        return switch (value) {
            case ParameterValue.Number n -> n.value().toPlainString();
            case ParameterValue.Text t -> t.value();
            case ParameterValue.TextSet s -> String.join(", ", s.values());
            case ParameterValue.Flag f -> Boolean.toString(f.value());
        };
    }

    public static RequirementPlan build(TemplateModel template, String origin, Contract baseline,
            Contract explicit, boolean fill, Set<String> removed, boolean machine, Review review,
            List<ProposedRequirement> proposals, RequirementExtractionDomainService vetting,
            Consumer<Contract> validate, boolean reviewable) {
        Map<String, ParameterValue> effective = new TreeMap<>(baseline.params());
        if (explicit != null) effective.putAll(explicit.params());
        if (explicit != null && !Collections.disjoint(removed, explicit.params().keySet())) {
            throw new DomainException(ResultCode.REQUIREMENT_CONFLICT, "A removed term is still explicit. Clear it first.");
        }
        removed.forEach(effective::remove);
        List<String> conflicts = new ArrayList<>();
        List<ExtractedRequirement> entries = new ArrayList<>();
        List<String> criteria = new ArrayList<>();
        List<String> suggestions = new ArrayList<>();
        Set<String> explained = new HashSet<>();
        Map<String, ParameterValue> proposed = new HashMap<>();
        int sequence = 0;
        for (ProposedRequirement proposal : proposals) {
            String id = "r" + ++sequence;
            String text = proposal.text();
            boolean external = EXTERNAL.matcher(text).find() || SOURCE.matcher(text).find()
                    || "UNVERIFIABLE".equals(proposal.check());
            if (external || "SEMANTIC".equals(proposal.check())) {
                String criterion = review == null ? text : review.edits().getOrDefault(id, text);
                boolean eligible = !external && reviewable;
                boolean declined = review != null && review.excluded().contains(id);
                boolean included = eligible && review != null && review.automatic() && !declined;
                if (included) requireObservable(criterion);
                if (eligible) suggestions.add(text);
                if (included && !criteria.contains(criterion)) criteria.add(criterion);
                String reason = external ? "The supplied evidence cannot establish this claim."
                        : !reviewable ? "The reviewer cannot inspect this input or output."
                        : declined ? "Removed from review." : "No AI Review purchased for this requirement.";
                entries.add(new ExtractedRequirement(text, null, Map.of(), included ? null : reason,
                        new ExtractedRequirement.CoverageDetail(id, external ? "UNVERIFIABLE" : "SEMANTIC",
                                included ? "AI_REVIEW" : machine || external ? "UNVERIFIED" : "CLIENT_REVIEW",
                                "BRIEF", declined ? "REMOVED" : "ACTIVE", eligible ? criterion : null,
                                included ? criteria.indexOf(criterion) : null)));
                continue;
            }

            var strict = STRICT.matcher(text);
            if ("TEXT_MAX_LENGTH".equals(proposal.check()) && strict.find()) {
                proposal = new ProposedRequirement(text, proposal.check(), Map.of("max_length",
                        new java.math.BigDecimal(strict.group(1)).subtract(java.math.BigDecimal.ONE)));
            }
            var vetted = vetting.adopt(template, new Contract(template.ref(), Map.of()), List.of(proposal), validate)
                    .requirements().getFirst();
            String reason = vetted.unmappedReason();
            String state = "ACTIVE";
            if (vetted.mapped() && (vetted.params().containsKey("schema")
                    || vetted.params().containsKey("background_colour") && !text.matches("(?is).*#[0-9a-f]{6}.*"))) {
                reason = "Supply the precise value in output terms.";
            }
            if (reason == null) {
                for (var param : vetted.params().entrySet()) {
                    String key = param.getKey();
                    ParameterValue value = param.getValue();
                    ParameterValue fixed = explicit == null ? null : explicit.params().get(key);
                    ParameterValue earlier = proposed.putIfAbsent(key, value);
                    if (removed.contains(key)) {
                        reason = "Removed from the automatic checks.";
                        state = "REMOVED";
                    } else if (fixed != null && !fixed.equals(value) || earlier != null && !earlier.equals(value)) {
                        reason = key.replace('_', ' ') + " conflicts. Your brief asks for " + display(value)
                                + " and the other term specifies " + display(fixed != null ? fixed : earlier) + ".";
                        conflicts.add(reason);
                        state = "SUPERSEDED";
                    } else if (fixed == null && !fill && !value.equals(effective.get(key))) {
                        reason = "Suggested only. Adopt this value to enforce it.";
                        state = "PROPOSED";
                    } else {
                        effective.put(key, value);
                    }
                }
            }
            if (reason == null) explained.addAll(vetted.params().keySet());
            String source = reason == null && explicit != null && !vetted.params().isEmpty()
                    && explicit.params().entrySet().containsAll(vetted.params().entrySet()) ? "CLIENT_AND_BRIEF" : "BRIEF";
            entries.add(new ExtractedRequirement(text, reason == null ? vetted.check() : null,
                    vetted.params(), reason, new ExtractedRequirement.CoverageDetail(id,
                    vetted.mapped() ? "DETERMINISTIC" : "UNVERIFIABLE",
                    reason == null ? "AUTOMATIC_CHECK" : "UNVERIFIED", source, state, null, null)));
        }

        for (var param : effective.entrySet()) {
            String key = param.getKey();
            if (explained.contains(key)) continue;
            String check = template.checks().stream().filter(c -> !CheckLibrary.isFinding(c)
                    && CheckLibrary.parametersOf(c).map(e -> e.reads().contains(key)
                    && (e.alwaysRuns() || e.activatedBy().stream().anyMatch(effective::containsKey))).orElse(false))
                    .findFirst().orElse(null);
            entries.add(new ExtractedRequirement(key, check, Map.of(key, param.getValue()),
                    check == null ? "This parameter alone does not activate a check." : null,
                    new ExtractedRequirement.CoverageDetail("p-" + key, "DETERMINISTIC",
                            check == null ? "UNVERIFIED" : "AUTOMATIC_CHECK",
                            explicit != null && explicit.params().containsKey(key) ? "CLIENT"
                                    : param.getValue().equals(proposed.get(key)) ? "BRIEF" : "DEFAULT",
                            "ACTIVE", null, null)));
        }
        if (review != null) for (String criterion : review.criteria()) {
            requireObservable(criterion);
            criteria.add(criterion.strip());
            int index = criteria.size() - 1;
            entries.add(new ExtractedRequirement(criterion, null, Map.of(), null,
                    new ExtractedRequirement.CoverageDetail("c" + index, "SEMANTIC", "AI_REVIEW",
                            "CLIENT", "ACTIVE", criterion, index)));
        }
        Contract contract = new Contract(template.ref(), effective);
        validate.accept(contract);
        return new RequirementPlan(contract, new ExtractionRecord(template.ref(), ExtractionStatus.EXTRACTED,
                entries, 2, origin), List.copyOf(conflicts), List.copyOf(criteria), List.copyOf(suggestions));
    }
}
