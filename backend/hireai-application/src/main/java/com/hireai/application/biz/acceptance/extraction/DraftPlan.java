package com.hireai.application.biz.acceptance.extraction;

import com.hireai.utility.result.ResultCode;
import com.hireai.utility.exception.DomainException;
import com.hireai.domain.biz.acceptance.template.info.VersionFallback;
import com.hireai.domain.biz.acceptance.aireview.model.AiReviewQuote;
import com.hireai.domain.biz.acceptance.extraction.model.ExtractionRecord;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import java.util.*;
import java.time.Instant;

public record DraftPlan(UUID planId, Instant expiresAt, Contract contract, ExtractionRecord extraction,
                        List<String> conflicts, List<String> suggestions, AiReviewQuote quote,
                        String reviewReason, VersionFallback fallback, UUID versionId) {
    public void requireReady() {
        if (!conflicts.isEmpty()) throw new DomainException(ResultCode.REQUIREMENT_CONFLICT,
                String.join(". ", conflicts));
        if (reviewReason != null) throw new DomainException(ResultCode.REVIEW_REFUSED, reviewReason);
    }
}
