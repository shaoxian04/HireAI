package com.hireai.application.biz.task.impl;

import com.hireai.application.biz.ledger.wallet.WalletWriteAppService;
import com.hireai.application.biz.ledger.settlement.SettlementWriteAppService;
import com.hireai.application.biz.task.webhookdelivery.WebhookOutboxAppService;
import com.hireai.domain.biz.task.enums.OutputFormat;
import com.hireai.domain.biz.task.enums.TaskStatus;
import com.hireai.domain.biz.task.info.TaskSubmitInfo;
import com.hireai.domain.biz.task.model.OutputSpec;
import com.hireai.domain.biz.task.model.TaskModel;
import com.hireai.domain.biz.task.repository.TaskRepository;
import com.hireai.domain.biz.task.service.TaskSubmitDomainService;
import com.hireai.utility.exception.DomainException;
import com.hireai.domain.shared.model.Money;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TaskWriteAppServiceImplTest {

    @Mock TaskRepository taskRepository;
    @Mock TaskSubmitDomainService taskSubmitDomainService;
    @Mock WalletWriteAppService walletWriteAppService;
    @Mock ApplicationEventPublisher eventPublisher;
    @Mock SettlementWriteAppService settlementWriteAppService;
    @Mock WebhookOutboxAppService webhookOutboxAppService;
    @Mock com.hireai.domain.biz.task.dispatchattempt.repository.DispatchAttemptRepository dispatchAttemptRepository;

    @Mock com.hireai.application.biz.acceptance.TemplateReadAppService templateReadAppService;

    private TaskWriteAppServiceImpl service() {
        return new TaskWriteAppServiceImpl(taskRepository, taskSubmitDomainService,
                walletWriteAppService, eventPublisher, settlementWriteAppService, webhookOutboxAppService,
                dispatchAttemptRepository, java.time.Clock.systemUTC(),
                templateReadAppService,
                org.mockito.Mockito.mock(com.hireai.application.biz.task.item.TaskItemAppService.class),
                org.mockito.Mockito.mock(com.hireai.domain.biz.offering.agent.repository.AgentRepository.class),
                org.mockito.Mockito.mock(com.hireai.domain.biz.acceptance.coverage.service.OfferCoverageDomainService.class),
                org.mockito.Mockito.mock(com.hireai.application.biz.acceptance.aireview.AiReviewAppService.class),
                org.mockito.Mockito.mock(com.hireai.application.biz.acceptance.extraction.impl.PolicyDefaults.class));
    }

    private static com.hireai.domain.biz.acceptance.template.model.TemplateModel textBasic() {
        return new com.hireai.domain.biz.acceptance.template.model.TemplateModel(
                com.hireai.domain.biz.acceptance.template.model.GenericTemplates.TEXT_BASIC_V1, "Text", null,
                com.hireai.domain.biz.acceptance.template.enums.OutputShape.TEXT, java.util.List.of(),
                java.util.List.of(), com.hireai.domain.biz.acceptance.template.enums.ExpectationMode.NONE,
                java.util.Map.of("FULFILLED", java.math.BigDecimal.ONE,
                        "PARTIALLY_FULFILLED", new java.math.BigDecimal("0.5"),
                        "NOT_FULFILLED", java.math.BigDecimal.ZERO),
                com.hireai.domain.biz.acceptance.template.enums.TemplateStatus.ACTIVE, Instant.now());
    }

    private TaskModel submittedTask() {
        return TaskModel.submit(UUID.randomUUID(), "title", "desc", Money.of("10.00"),
                new OutputSpec(OutputFormat.TEXT, null, "summary"), "general");
    }

    @Test
    void assignAndQueueTransitionsAndSaves() {
        TaskModel task = submittedTask();
        UUID agentVersionId = UUID.randomUUID();
        Instant deadline = Instant.now().plusSeconds(120);
        when(taskRepository.findById(task.id())).thenReturn(Optional.of(task));
        when(taskRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        service().assignAndQueue(task.id(), agentVersionId, deadline);

        ArgumentCaptor<TaskModel> captor = ArgumentCaptor.forClass(TaskModel.class);
        verify(taskRepository).save(captor.capture());
        assertThat(captor.getValue().status()).isEqualTo(TaskStatus.QUEUED);
        assertThat(captor.getValue().agentVersionId()).isEqualTo(agentVersionId);
        verify(taskRepository).stampExecutionDeadline(task.id(), deadline);
    }

    @Test
    void markAwaitingAgentTransitionsAndSaves() {
        TaskModel task = submittedTask();
        when(taskRepository.findById(task.id())).thenReturn(Optional.of(task));
        when(taskRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        service().markAwaitingAgent(task.id(), null);

        ArgumentCaptor<TaskModel> captor = ArgumentCaptor.forClass(TaskModel.class);
        verify(taskRepository).save(captor.capture());
        assertThat(captor.getValue().status()).isEqualTo(TaskStatus.AWAITING_AGENT);
    }

    @Test
    void assignAndQueueThrowsNotFoundForMissingTask() {
        UUID taskId = UUID.randomUUID();
        when(taskRepository.findById(taskId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service().assignAndQueue(taskId, UUID.randomUUID(), Instant.now().plusSeconds(120)))
                .isInstanceOf(DomainException.class);
    }

    @Test
    void directBookingPersistsThePinnedAgentVersion() {
        UUID versionId = UUID.randomUUID();
        TaskSubmitInfo submitInfo = new TaskSubmitInfo(UUID.randomUUID(), "title", "desc",
                Money.of("10.00"), new OutputSpec(OutputFormat.TEXT, null, "summary"), "general");
        TaskModel submittedTask = submittedTask();
        when(taskSubmitDomainService.submit(submitInfo)).thenReturn(submittedTask);
        when(taskRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        service().submitDirectlyBooked(submitInfo, versionId);

        verify(taskRepository).pinAgentVersion(submittedTask.id(), versionId);
    }

    @Test
    void openSubmitDoesNotPin() {
        TaskSubmitInfo submitInfo = new TaskSubmitInfo(UUID.randomUUID(), "title", "desc",
                Money.of("10.00"), new OutputSpec(OutputFormat.TEXT, null, "summary"), "general");
        UUID taskId = UUID.randomUUID();
        TaskModel submittedTask = TaskModel.submit(taskId, "title", "desc", Money.of("10.00"),
                new OutputSpec(OutputFormat.TEXT, null, "summary"), "general");
        when(taskSubmitDomainService.submit(any())).thenReturn(submittedTask);
        when(taskRepository.save(any())).thenAnswer(i -> i.getArgument(0));
        com.hireai.domain.biz.acceptance.contract.model.Contract own = submitInfo.outputSpec().toContract();
        when(templateReadAppService.resolveNew(eq(own), any())).thenReturn(
                new com.hireai.domain.biz.acceptance.template.info.ContractResolution(
                        new com.hireai.domain.biz.acceptance.coverage.info.ContractTerms(
                                textBasic(), own),
                        null));

        service().submit(submitInfo);

        verify(taskRepository, never()).pinAgentVersion(any(), any());
    }

    @Test
    void registerMatchAttemptIncrementsAndReturnsNewCount() {
        UUID taskId = UUID.randomUUID();
        when(taskRepository.matchAttempts(taskId)).thenReturn(2);

        assertThat(service().registerMatchAttempt(taskId)).isEqualTo(2);

        verify(taskRepository).incrementMatchAttempts(taskId);
    }

    @Test
    void cancelRefundsFullBudgetAndCancels() {
        UUID clientId = UUID.randomUUID();
        Money budget = Money.of("100.00");
        TaskModel task = TaskModel.submit(clientId, "title", "desc", budget,
                new OutputSpec(OutputFormat.TEXT, null, "summary"), "general");
        UUID taskId = task.id();
        task = task.markAwaitingAgent();
        when(taskRepository.findById(taskId)).thenReturn(Optional.of(task));
        when(taskRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        service().cancelAwaitingAgentWithRefund(taskId);

        verify(taskRepository).save(argThat(t -> t.status() == TaskStatus.CANCELLED));
        verify(settlementWriteAppService).settleRejected(taskId, clientId, budget);
        verify(webhookOutboxAppService).enqueueFailed(any(), eq("CANCELLED"));
    }

    @Test
    void cancelIsANoOpWhenTaskAlreadyLeftAwaitingAgent() {
        UUID taskId = UUID.randomUUID();
        TaskModel task = submittedTask();
        when(taskRepository.findById(taskId)).thenReturn(Optional.of(task));

        service().cancelAwaitingAgentWithRefund(taskId);

        verify(taskRepository, never()).save(any());
        verifyNoInteractions(settlementWriteAppService);
    }

    @Test
    void pinnedFailFastIsANoOpOnceTheTaskHasMovedOn() {
        TaskModel queued = submittedTask().assignAndQueue(UUID.randomUUID());
        when(taskRepository.findByIdForUpdate(queued.id())).thenReturn(Optional.of(queued));

        service().cancelPinnedAsUnavailable(queued.id(), UUID.randomUUID());

        verify(taskRepository, never()).save(any());
        verifyNoInteractions(settlementWriteAppService, webhookOutboxAppService, dispatchAttemptRepository);
    }
}
