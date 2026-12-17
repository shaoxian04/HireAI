package com.hireai.application.biz.acceptance.extraction.impl;

import com.hireai.domain.biz.acceptance.aireview.model.AiReviewPolicy;
import com.hireai.application.biz.adjudication.dispute.DisputeFeeSchedule;
import com.hireai.domain.biz.adjudication.model.ReworkPolicy;
import com.hireai.domain.biz.task.rejection.model.RejectionWindows;
import com.hireai.domain.biz.task.model.ReviewWindow;
import com.hireai.domain.biz.acceptance.contract.model.AcceptancePolicy;
import org.springframework.stereotype.Component;
import lombok.RequiredArgsConstructor;

@Component
@RequiredArgsConstructor
public class PolicyDefaults {
    private final ReviewWindow review;
    private final RejectionWindows rejection;
    private final ReworkPolicy reworks;
    private final DisputeFeeSchedule disputes;
    private final AiReviewPolicy pricing;

    public AcceptancePolicy resolve(AcceptancePolicy requested) {
        var defaults = new AcceptancePolicy(Math.max(1, review.length().toSeconds()),
                Math.max(1, rejection.agentResponse().toSeconds()), Math.max(1, rejection.clientDecision().toSeconds()),
                reworks.maxReworks(), disputes.capShare(), pricing.maxFeeShare(), false);
        return requested == null ? defaults : requested.resolve(defaults);
    }
}
