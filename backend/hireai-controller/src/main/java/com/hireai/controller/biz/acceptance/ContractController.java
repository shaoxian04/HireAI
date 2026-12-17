package com.hireai.controller.biz.acceptance;

import com.hireai.controller.biz.task.dto.DirectBookRequest;
import com.hireai.domain.shared.model.Money;
import com.hireai.controller.config.CurrentApiKeyProvider;
import com.hireai.application.biz.acceptance.extraction.PlanInput;
import com.hireai.controller.biz.acceptance.converter.ContractRequest2ModelConverter;
import com.hireai.application.biz.acceptance.TemplateReadAppService;
import com.hireai.application.biz.acceptance.extraction.ContractDraftAppService;
import com.hireai.controller.base.BaseController;
import com.hireai.controller.base.WebResult;
import com.hireai.controller.biz.acceptance.converter.Acceptance2DTOConverter;
import com.hireai.controller.biz.acceptance.dto.ContractDraftDTO;
import com.hireai.controller.biz.acceptance.dto.ContractDraftRequest;
import com.hireai.controller.biz.task.dto.SubmitTaskRequest;
import com.hireai.domain.biz.acceptance.contract.model.Contract;
import com.hireai.domain.biz.task.model.OutputSpec;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;


/**
 * Contract drafts (spec S6, D28 Q28b): {@code POST /api/contracts/draft} returns the Contract the
 * platform would extract from a description, without creating a Task or freezing anything. A Client
 * can edit it and submit it as its own Contract (mode 2). Reachable by a human CLIENT or an API key.
 */
@RestController
@RequestMapping("/api/contracts")
public class ContractController extends BaseController {

    private final CurrentApiKeyProvider keys;
    private final ContractDraftAppService contractDraftAppService;
    private final TemplateReadAppService templateReadAppService;
    private final com.hireai.controller.config.CurrentUserProvider currentUser;

    public ContractController(CurrentApiKeyProvider keys, ContractDraftAppService contractDraftAppService,
                              TemplateReadAppService templateReadAppService,
                              com.hireai.controller.config.CurrentUserProvider currentUser) {
        this.keys = keys;
        this.contractDraftAppService = contractDraftAppService;
        this.templateReadAppService = templateReadAppService;
        this.currentUser = currentUser;
    }

    @PostMapping("/draft")
    public WebResult<ContractDraftDTO> draft(@Valid @RequestBody ContractDraftRequest request) {
        SubmitTaskRequest.OutputSpecRequest spec = request.outputSpec();
        var fixed = ContractRequest2ModelConverter.toModel(request.contract());
        if (fixed != null) templateReadAppService.requireNamedChecks(fixed, request.contract().checks());
        var input = new PlanInput(currentUser.currentUserId(), keys.current().isPresent(), request.title(),
                request.description(), request.category(), request.budget() == null ? null : Money.of(request.budget()),
                request.deadlineSeconds(), request.agentId(), request.engagementId(),
                request.items() == null ? null : request.items().stream().map(DirectBookRequest.ItemRequest::toInfo).toList(),
                request.inspectionLevel(), spec == null ? null : new OutputSpec(spec.format(), spec.schema(),
                spec.acceptanceCriteria()), fixed, request.options());
        return ok(Acceptance2DTOConverter.toDTO(contractDraftAppService.plan(input, false)));
    }
}
