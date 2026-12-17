package com.hireai.application.biz.acceptance.extraction;

import com.hireai.domain.biz.acceptance.extraction.model.RequirementPlan;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import com.hireai.domain.biz.task.model.OutputSpec;
import com.hireai.domain.biz.task.sampling.enums.InspectionLevel;
import com.hireai.domain.biz.task.item.info.ItemInput;
import com.hireai.domain.shared.model.Money;
import java.util.*;

public record PlanInput(UUID owner, boolean machine, String title, String description, String category,
                        Money budget, Long deadline, UUID agentId, UUID engagementId, List<ItemInput> items,
                        InspectionLevel inspection, OutputSpec hint, Contract explicit, Options options) {
    public record Options(UUID planId, String template, boolean fillUnset, Set<String> removed,
                          RequirementPlan.Review review) {
        public Options {
            removed = removed == null ? Set.of() : Collections.unmodifiableSet(new TreeSet<>(removed));
        }
        public static final Options EMPTY = new Options(null, null, false, Set.of(), null);
    }

    public PlanInput {
        title = title == null ? "" : title.strip();
        description = description.strip();
        category = category == null || category.isBlank() ? null : category.strip().toLowerCase(Locale.ROOT);
        items = items == null ? List.of() : List.copyOf(items);
        options = options == null ? Options.EMPTY : options;
    }

    public boolean sameBrief(PlanInput other) {
        return owner.equals(other.owner) && machine == other.machine && title.equals(other.title)
                && description.equals(other.description) && Objects.equals(category, other.category)
                && Objects.equals(deadline, other.deadline) && Objects.equals(hint, other.hint)
                && Objects.equals(engagementId, other.engagementId) && items.equals(other.items)
                && inspection == other.inspection && Objects.equals(explicit, other.explicit)
                && Objects.equals(options.template, other.options.template)
                && options.fillUnset == other.options.fillUnset && options.removed.equals(other.options.removed)
                && Objects.equals(options.review, other.options.review);
    }
}
