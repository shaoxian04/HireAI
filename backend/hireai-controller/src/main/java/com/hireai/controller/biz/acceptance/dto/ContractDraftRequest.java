package com.hireai.controller.biz.acceptance.dto;

import com.hireai.controller.biz.task.dto.DirectBookRequest.ItemRequest;
import java.math.BigDecimal;
import com.hireai.domain.biz.task.sampling.enums.InspectionLevel;
import java.util.Set;
import java.util.UUID;
import com.hireai.application.biz.acceptance.extraction.PlanInput;
import com.hireai.controller.biz.task.dto.DirectBookRequest;
import com.hireai.controller.biz.task.dto.SubmitTaskRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** A non-funding preview for a direct or routed submission. */
public record ContractDraftRequest(
        @Size(max = 200) String title,
        @NotBlank @Size(max = 5000) String description,
        @Size(max = 64) String template,
        @Valid SubmitTaskRequest.OutputSpecRequest outputSpec,
        @Valid ContractRequest contract,
        @Size(max = 100) String category,
        @jakarta.validation.constraints.Positive BigDecimal budget,
        @jakarta.validation.constraints.Positive Long deadlineSeconds,
        UUID agentId, UUID engagementId, InspectionLevel inspectionLevel,
        @Size(min = 1, max = 1000) java.util.List<@Valid @jakarta.validation.constraints.NotNull ItemRequest> items,
        @Valid DirectBookRequest.AiReviewRequest aiReview,
        UUID planId, boolean fillUnset, @Size(max = 32) Set<@NotBlank String> removed
) {
    public PlanInput.Options options() {
        return new PlanInput.Options(planId, template, fillUnset, removed, aiReview == null ? null : aiReview.selection());
    }

}
