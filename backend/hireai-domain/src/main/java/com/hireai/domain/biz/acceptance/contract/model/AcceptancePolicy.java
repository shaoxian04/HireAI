package com.hireai.domain.biz.acceptance.contract.model;

import com.hireai.utility.exception.DomainException;
import com.hireai.utility.result.ResultCode;
import java.math.BigDecimal;

/** Partial on input. All fields are materialized before a new agreement is frozen. */
public record AcceptancePolicy(Long reviewSeconds, Long responseSeconds, Long decisionSeconds,
                               Integer maxReworks, BigDecimal arbitrationCap, BigDecimal reviewCap,
                               boolean customized) {
    public AcceptancePolicy {
        window("reviewSeconds", reviewSeconds);
        window("responseSeconds", responseSeconds);
        window("decisionSeconds", decisionSeconds);
        if (maxReworks != null && (maxReworks < 0 || maxReworks > 5)) {
            throw invalid("maxReworks must be 0–5");
        }
        arbitrationCap = share("arbitrationCap", arbitrationCap, new BigDecimal("0.20"));
        reviewCap = share("reviewCap", reviewCap, new BigDecimal("0.10"));
    }

    private static void window(String name, Long value) {
        if (value != null && (value < 1 || value > 2592000)) throw invalid(name + " must be 1–2592000 seconds");
    }

    private static BigDecimal share(String name, BigDecimal value, BigDecimal ceiling) {
        if (value == null) return null;
        if (value.signum() < 0 || value.compareTo(ceiling) > 0) throw invalid(name + " must be 0–" + ceiling);
        return value.stripTrailingZeros();
    }

    private static DomainException invalid(String detail) {
        return new DomainException(ResultCode.VALIDATION_ERROR, "policy." + detail);
    }

    public AcceptancePolicy resolve(AcceptancePolicy defaults) {
        BigDecimal arbitration = arbitrationCap == null ? defaults.arbitrationCap : arbitrationCap;
        BigDecimal review = reviewCap == null ? defaults.reviewCap : reviewCap;
        if (arbitration.compareTo(defaults.arbitrationCap) > 0 || review.compareTo(defaults.reviewCap) > 0) {
            throw invalid("fee shares exceed platform ceilings");
        }
        AcceptancePolicy values = new AcceptancePolicy(
                reviewSeconds == null ? defaults.reviewSeconds : reviewSeconds,
                responseSeconds == null ? defaults.responseSeconds : responseSeconds,
                decisionSeconds == null ? defaults.decisionSeconds : decisionSeconds,
                maxReworks == null ? defaults.maxReworks : maxReworks, arbitration, review, false);
        return values.equals(defaults) ? defaults : new AcceptancePolicy(values.reviewSeconds,
                values.responseSeconds, values.decisionSeconds, values.maxReworks, arbitration, review, true);
    }
}
