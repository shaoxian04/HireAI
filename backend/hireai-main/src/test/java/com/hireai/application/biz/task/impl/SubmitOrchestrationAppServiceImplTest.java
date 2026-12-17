package com.hireai.application.biz.task.impl;

import com.hireai.domain.biz.acceptance.extraction.model.ContractExtraction;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import com.hireai.domain.biz.acceptance.aireview.model.AiReviewTerms;
import com.hireai.application.biz.acceptance.extraction.DraftPlan;
import com.hireai.application.biz.acceptance.extraction.PlanInput;
import com.hireai.application.biz.task.DirectBookingAppService;
import com.hireai.application.biz.task.SubmitContext;
import com.hireai.application.biz.task.SubmitOrchestrationAppService;
import com.hireai.application.biz.task.TaskWriteAppService;
import com.hireai.application.port.query.SpendReadPort;
import com.hireai.domain.biz.task.idempotency.model.IdempotencyRecord;
import com.hireai.domain.biz.task.idempotency.repository.ApiKeyTaskRepository;
import com.hireai.domain.biz.task.idempotency.repository.IdempotencyRepository;
import com.hireai.domain.biz.task.enums.OutputFormat;
import com.hireai.domain.biz.task.info.DirectBookingInfo;
import com.hireai.domain.biz.task.info.TaskSubmitInfo;
import com.hireai.domain.biz.task.model.OutputSpec;
import com.hireai.domain.shared.model.Money;
import com.hireai.utility.exception.DomainException;
import com.hireai.utility.result.ResultCode;
import com.hireai.support.category.TestCategories;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SubmitOrchestrationAppServiceImplTest {

    private final TaskWriteAppService write = mock(TaskWriteAppService.class);
    private final DirectBookingAppService direct = mock(DirectBookingAppService.class);
    private final IdempotencyRepository idem = mock(IdempotencyRepository.class);
    private final ApiKeyTaskRepository attribution = mock(ApiKeyTaskRepository.class);
    private final SpendReadPort spendRead = mock(SpendReadPort.class);
    private final Instant fixed = Instant.parse("2026-07-15T10:00:00Z");
    private final com.hireai.application.biz.acceptance.extraction.ContractDraftAppService drafts =
            mock(com.hireai.application.biz.acceptance.extraction.ContractDraftAppService.class, inv -> {
                if (!inv.getMethod().getName().equals("plan")) return null;
                PlanInput in = inv.getArgument(0);
                Contract terms = in.explicit() != null ? in.explicit() : in.hint() != null
                        ? in.hint().toContract() : new OutputSpec(OutputFormat.TEXT, null, null).toContract();
                if (in.options().review() != null) terms = terms.withAiReview(
                        new AiReviewTerms(in.options().review().criteria(), Money.of("1.50")));
                return new DraftPlan(null, null, terms, ContractExtraction.unavailable(terms).record(),
                        List.of(), List.of(), null, null, null, null);
            });

    private final SubmitOrchestrationAppService svc = new SubmitOrchestrationAppServiceImpl(
            write, direct, idem, attribution, spendRead, TestCategories.listOf("cat", "other"),
            Clock.fixed(fixed, ZoneOffset.UTC), drafts);

    // ---- submit modes (spec S6) ----

    @Test
    void aDescriptionOnlySubmitAdoptsTheExtractedContractAndRecordsTheExtraction() {
        UUID owner = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        when(write.submit(any())).thenReturn(taskId);

        svc.submitRouted(new SubmitContext(owner, null, null, null, null), info(owner, "20.00"));

        org.mockito.ArgumentCaptor<TaskSubmitInfo> submitted = org.mockito.ArgumentCaptor.forClass(TaskSubmitInfo.class);
        verify(write).submit(submitted.capture());
        assertThat(submitted.getValue().contract()).isEqualTo(new OutputSpec(OutputFormat.JSON, "{}", "ok").toContract());
        verify(drafts).plan(any(), eq(true));
        verify(write).recordExtraction(eq(taskId), any());
    }

    @Test
    void aSubmitWithAContractIsAlsoInterpreted() {
        UUID owner = UUID.randomUUID();
        when(write.submit(any())).thenReturn(UUID.randomUUID());
        TaskSubmitInfo base = info(owner, "20.00");
        TaskSubmitInfo withContract = new TaskSubmitInfo(owner, "T", "desc", base.budget(), base.outputSpec(), "cat",
                null, base.outputSpec().toContract());

        svc.submitRouted(new SubmitContext(owner, null, null, null, null), withContract);

        verify(drafts).plan(any(), eq(true));
        verify(write).recordExtraction(any(), any());
    }

    @Test
    void aDescriptionOnlyReplayReturnsTheFirstTaskWithoutExtractingAgain() {
        UUID owner = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        SubmitContext ctx = new SubmitContext(owner, "idem-x", null, null, null);
        when(idem.find(owner, "idem-x")).thenReturn(Optional.empty());
        when(write.submit(any())).thenReturn(taskId);
        svc.submitRouted(ctx, info(owner, "20.00"));
        org.mockito.ArgumentCaptor<IdempotencyRecord> stored = org.mockito.ArgumentCaptor.forClass(IdempotencyRecord.class);
        verify(idem).insert(stored.capture());
        when(idem.find(owner, "idem-x")).thenReturn(Optional.of(stored.getValue()));

        UUID replay = svc.submitRouted(ctx, info(owner, "20.00"));

        assertThat(replay).isEqualTo(taskId);
        verify(drafts).plan(any(), eq(true));
    }

    private TaskSubmitInfo info(UUID owner, String budget) {
        return new TaskSubmitInfo(owner, "T", "desc", Money.of(budget),
                new OutputSpec(OutputFormat.JSON, "{}", "ok"), "cat");
    }

    // ---- idempotency ----

    @Test
    void firstSubmitWithKeyPersistsRecordAndAttributes() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        SubmitContext ctx = new SubmitContext(owner, "idem-1", keyId, null, null);
        when(idem.find(owner, "idem-1")).thenReturn(Optional.empty());
        when(write.submit(any())).thenReturn(taskId);

        UUID result = svc.submitRouted(ctx, info(owner, "20.00"));

        assertThat(result).isEqualTo(taskId);
        verify(write).submit(any());
        verify(idem).insert(any(IdempotencyRecord.class));
        verify(attribution).attribute(eq(taskId), eq(keyId), any(), eq(fixed));
    }

    @Test
    void replayWithSameKeyAndFingerprintReturnsExistingTaskWithoutResubmitting() {
        UUID owner = UUID.randomUUID();
        UUID existing = UUID.randomUUID();
        TaskSubmitInfo info = info(owner, "20.00");
        // Stub find() to return a record whose fingerprint EQUALS what the service will compute
        // (fingerprintFor mirrors SubmitOrchestrationAppServiceImpl.fingerprint exactly).
        when(idem.find(eq(owner), eq("idem-1"))).thenReturn(Optional.of(
                new IdempotencyRecord(UUID.randomUUID(), owner, "idem-1",
                        fingerprintFor(info), existing, fixed)));
        SubmitContext ctx = new SubmitContext(owner, "idem-1", null, null, null);

        UUID result = svc.submitRouted(ctx, info);

        assertThat(result).isEqualTo(existing);
        verify(write, never()).submit(any());
        verify(idem, never()).insert(any());
    }

    @Test
    void replayWithSameKeyButDifferentFingerprintIs409() {
        UUID owner = UUID.randomUUID();
        when(idem.find(eq(owner), eq("idem-1"))).thenReturn(Optional.of(
                new IdempotencyRecord(UUID.randomUUID(), owner, "idem-1",
                        "a-totally-different-fingerprint", UUID.randomUUID(), fixed)));
        SubmitContext ctx = new SubmitContext(owner, "idem-1", null, null, null);

        assertThatThrownBy(() -> svc.submitRouted(ctx, info(owner, "20.00")))
                .isInstanceOf(DomainException.class)
                .satisfies(e -> assertThat(((DomainException) e).resultCode())
                        .isEqualTo(ResultCode.IDEMPOTENCY_CONFLICT));
        verify(write, never()).submit(any());
    }

    @Test
    void concurrentInsertRaceReReadsWinnerAndReturnsItsTask() {
        UUID owner = UUID.randomUUID();
        UUID winner = UUID.randomUUID();
        TaskSubmitInfo info = info(owner, "20.00");
        SubmitContext ctx = new SubmitContext(owner, "idem-1", null, null, null);
        // Pre-check finds nothing; submit runs; insert loses the UNIQUE race; re-read finds the winner.
        when(idem.find(eq(owner), eq("idem-1")))
                .thenReturn(Optional.empty())                              // pre-check
                .thenReturn(Optional.of(new IdempotencyRecord(UUID.randomUUID(), owner, "idem-1",
                        fingerprintFor(info), winner, fixed)));            // re-read after violation
        when(write.submit(any())).thenReturn(UUID.randomUUID());
        org.mockito.Mockito.doThrow(new DataIntegrityViolationException("dup"))
                .when(idem).insert(any());

        UUID result = svc.submitRouted(ctx, info);

        assertThat(result).isEqualTo(winner);
    }

    // ---- spend cap ----

    @Test
    void concurrentCapExceededIs409AndNeverSubmits() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        SubmitContext ctx = new SubmitContext(owner, null, keyId, new BigDecimal("100.00"), null);
        when(spendRead.committedFor(keyId)).thenReturn(new BigDecimal("90.00"));

        assertThatThrownBy(() -> svc.submitRouted(ctx, info(owner, "20.00")))
                .isInstanceOf(DomainException.class)
                .satisfies(e -> assertThat(((DomainException) e).resultCode())
                        .isEqualTo(ResultCode.SPEND_CAP_EXCEEDED));
        verify(write, never()).submit(any());
    }

    @Test
    void dailyCapExceededIs409() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        SubmitContext ctx = new SubmitContext(owner, null, keyId, null, new BigDecimal("50.00"));
        when(spendRead.dailySpendFor(eq(keyId), eq(fixed.minusSeconds(86400))))
                .thenReturn(new BigDecimal("40.00"));

        assertThatThrownBy(() -> svc.submitRouted(ctx, info(owner, "20.00")))
                .isInstanceOf(DomainException.class);
        verify(write, never()).submit(any());
    }

    @Test
    void uncappedKeyNeverReadsSpendAndSubmits() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        SubmitContext ctx = new SubmitContext(owner, null, keyId, null, null);
        when(write.submit(any())).thenReturn(taskId);

        assertThat(svc.submitRouted(ctx, info(owner, "20.00"))).isEqualTo(taskId);
        verify(spendRead, never()).committedFor(any());
        verify(spendRead, never()).dailySpendFor(any(), any());
    }

    // ---- direct booking uses the same guards ----

    @Test
    void submitDirectAppliesGuardsAndDelegatesToBooking() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        DirectBookingInfo info = new DirectBookingInfo(owner, "T", "d", Money.of("20.00"), UUID.randomUUID());
        SubmitContext ctx = new SubmitContext(owner, null, keyId, null, null);
        when(direct.book(any(), any())).thenReturn(taskId);

        assertThat(svc.submitDirect(ctx, info)).isEqualTo(taskId);
        verify(direct).book(any(), any());
        verify(attribution).attribute(eq(taskId), eq(keyId), any(), eq(fixed));
    }

    @Test
    void theSpendCapsCountTheAiReviewFeeFrozenWithTheBooking() {
        UUID owner = UUID.randomUUID();
        UUID keyId = UUID.randomUUID();
        UUID agentId = UUID.randomUUID();
        DirectBookingInfo info = new DirectBookingInfo(owner, "T", "d", Money.of("20.00"), agentId, null, null,
                null, null, null, List.of("is polite"), null);
        when(direct.quoteAiReview(agentId, null, Money.of("20.00"), 1)).thenReturn(
                new com.hireai.domain.biz.acceptance.aireview.model.AiReviewQuote(Money.of("1.50"), Money.of("2.00"),
                        true, null));
        // 20.00 price + 1.50 fee = 21.50 frozen: over a 21.00 cap, under neither alone.
        SubmitContext capped = new SubmitContext(owner, null, keyId, new BigDecimal("21.00"), null);
        when(spendRead.committedFor(keyId)).thenReturn(BigDecimal.ZERO);
        assertThatThrownBy(() -> svc.submitDirect(capped, info)).isInstanceOfSatisfying(DomainException.class,
                e -> assertThat(e.resultCode()).isEqualTo(ResultCode.SPEND_CAP_EXCEEDED));
        verify(direct, never()).book(any(), any());

        UUID taskId = UUID.randomUUID();
        when(direct.book(any(), any())).thenReturn(taskId);
        svc.submitDirect(new SubmitContext(owner, null, keyId, null, null), info);
        verify(attribution).attribute(eq(taskId), eq(keyId), eq(new BigDecimal("21.50")), eq(fixed));
    }

    // Mirrors SubmitOrchestrationAppServiceImpl.fingerprint(TaskSubmitInfo) + specJson(OutputSpec)
    // BYTE-FOR-BYTE. If you change the impl's rendering, change this too.
    private static String fingerprintFor(TaskSubmitInfo i) {
        OutputSpec s = i.outputSpec();
        String specJson = s == null ? "∅"
                : s.format() + "|" + nz(s.schema()) + "|" + nz(s.acceptanceCriteria());
        return com.hireai.application.biz.task.SubmitFingerprint.of(
                i.title(), i.description(), i.category(), i.budget().value(), specJson);
    }

    private static String nz(String s) { return s == null ? "∅" : s; }
}
