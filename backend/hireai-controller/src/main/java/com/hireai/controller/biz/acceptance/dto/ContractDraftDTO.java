package com.hireai.controller.biz.acceptance.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ContractDraftDTO(ContractDTO contract, ExtractionDTO extraction, UUID planId, Instant expiresAt,
                               List<String> conflicts, List<String> suggestions, Quote quote, String reviewReason,
                               VersionFallbackDTO fallback, UUID versionId) {
    public record Quote(BigDecimal fee, BigDecimal maxFee, boolean available, String reason, String sizeBasis,
                        BigDecimal size, String band, boolean conditional) {}
}
