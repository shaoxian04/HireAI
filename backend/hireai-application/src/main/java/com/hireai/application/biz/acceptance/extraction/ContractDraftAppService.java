package com.hireai.application.biz.acceptance.extraction;

import java.util.UUID;

/** Interpretation is performed before starting the funding transaction. */
public interface ContractDraftAppService {
    DraftPlan plan(PlanInput input, boolean submitting);
    DraftPlan preview(UUID id, PlanInput input);
}
