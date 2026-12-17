package com.hireai.controller.biz.agent;

import com.hireai.controller.biz.acceptance.converter.ContractRequest2ModelConverter;
import com.hireai.application.biz.offering.agent.AgentReadAppService;
import com.hireai.application.biz.offering.agent.AgentStorefrontAppService;
import com.hireai.application.biz.offering.agent.AgentWriteAppService;
import com.hireai.application.biz.reputation.ReputationReadAppService;
import com.hireai.controller.base.BaseController;
import com.hireai.controller.base.WebResult;
import com.hireai.controller.biz.agent.converter.AgentModel2DTOConverter;
import com.hireai.application.port.query.BuilderStatsQueryPort;
import com.hireai.controller.biz.acceptance.converter.OfferRequest2ModelConverter;
import com.hireai.controller.biz.agent.dto.AgentDTO;
import com.hireai.controller.biz.agent.dto.AgentProfileViewDTO;
import com.hireai.controller.biz.agent.dto.AgentReputationDTO;
import com.hireai.controller.biz.agent.dto.AgentStatsDTO;
import com.hireai.controller.biz.agent.dto.PublishVersionRequest;
import com.hireai.controller.biz.agent.dto.RegisterAgentRequest;
import com.hireai.controller.biz.agent.dto.RegisteredAgentDTO;
import com.hireai.controller.biz.agent.dto.SigningSecretDTO;
import com.hireai.controller.biz.agent.dto.RespondReviewRequest;
import com.hireai.controller.biz.agent.dto.ReviewDTO;
import com.hireai.controller.biz.agent.dto.UpdateProfileRequest;
import com.hireai.controller.config.CurrentUserProvider;
import com.hireai.utility.result.ResultCode;
import com.hireai.domain.biz.offering.agent.info.AgentRegisterInfo;
import com.hireai.domain.biz.offering.agent.info.AgentRegistration;
import com.hireai.domain.biz.offering.agent.info.PublishVersionInfo;
import com.hireai.domain.biz.offering.storefront.info.ProfileUpdateInfo;
import com.hireai.domain.biz.offering.agent.model.AgentModel;
import com.hireai.domain.biz.offering.agent.repository.AgentQuery;
import com.hireai.domain.biz.task.model.OutputSpec;
import com.hireai.utility.exception.DomainException;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Agent HTTP surface. Thin: validate the request, resolve owner identity server-side, build
 * the domain carrier, call one app service, wrap the result. Owner identity comes from
 * {@link CurrentUserProvider} (the JWT principal) — never from path or body (Invariant #5).
 */
@RestController
@RequestMapping("/api/agents")
public class AgentController extends BaseController {

    private final AgentWriteAppService writeAppService;
    private final AgentReadAppService readAppService;
    private final AgentStorefrontAppService storefrontAppService;
    private final ReputationReadAppService reputationReadAppService;
    private final CurrentUserProvider currentUser;
    private final int defaultMaxConcurrent;

    public AgentController(AgentWriteAppService writeAppService,
                           AgentReadAppService readAppService,
                           AgentStorefrontAppService storefrontAppService,
                           ReputationReadAppService reputationReadAppService,
                           CurrentUserProvider currentUser,
                           @Value("${hireai.matching.default-max-concurrent:5}") int defaultMaxConcurrent) {
        this.writeAppService = writeAppService;
        this.readAppService = readAppService;
        this.storefrontAppService = storefrontAppService;
        this.reputationReadAppService = reputationReadAppService;
        this.currentUser = currentUser;
        this.defaultMaxConcurrent = defaultMaxConcurrent;
    }

    @PostMapping
    public WebResult<RegisteredAgentDTO> register(@Valid @RequestBody RegisterAgentRequest request) {
        UUID ownerId = currentUser.currentUserId();
        RegisterAgentRequest.OutputSpecRequest specRequest = request.outputSpec();
        if (specRequest == null ? request.defaultContract() == null || request.offer() == null
                : request.defaultContract() != null || request.offer() != null) {
            throw new DomainException(ResultCode.VALIDATION_ERROR, "Supply defaultContract and offer together");
        }
        AgentRegisterInfo info = new AgentRegisterInfo(
                ownerId,
                request.name(),
                specRequest == null ? null : new OutputSpec(specRequest.format(), specRequest.schema(), specRequest.acceptanceCriteria()),
                request.capabilityCategories(),
                request.webhookUrl(),
                request.maxExecutionSeconds(),
                request.price(),
                request.maxConcurrent() == null ? defaultMaxConcurrent : request.maxConcurrent(),
                request.suggestedCategory(), ContractRequest2ModelConverter.toModel(request.defaultContract()),
                OfferRequest2ModelConverter.toModel(request.offer()), request.deliveryDescription());
        AgentRegistration registration = writeAppService.register(info);
        AgentDTO dto = toDTO(readAppService.getForOwner(registration.agentId(), ownerId));
        return ok(new RegisteredAgentDTO(dto, registration.signingSecret()));
    }

    /**
     * Owner-only: replaces the agent's AgentSigningSecret and returns the new value, once. Also how
     * an agent registered before secrets existed gets its first one. BUILDER-only in SecurityConfig
     * (JWT-only: an API key cannot mint agent secrets); a foreign agent is NOT_FOUND.
     */
    @PostMapping("/{agentId}/rotate-secret")
    public WebResult<SigningSecretDTO> rotateSigningSecret(@PathVariable("agentId") UUID agentId) {
        String secret = writeAppService.rotateSigningSecret(agentId, currentUser.currentUserId());
        return ok(new SigningSecretDTO(agentId, secret));
    }

    @PostMapping("/{agentId}/activate")
    public WebResult<AgentDTO> activate(@PathVariable("agentId") UUID agentId) {
        UUID ownerId = currentUser.currentUserId();
        writeAppService.activate(agentId, ownerId);
        AgentDTO dto = toDTO(readAppService.getForOwner(agentId, ownerId));
        return ok(dto);
    }

    @PostMapping("/{agentId}/suspend")
    public WebResult<AgentDTO> suspend(@PathVariable("agentId") UUID agentId) {
        UUID ownerId = currentUser.currentUserId();
        writeAppService.suspend(agentId, ownerId);
        return ok(toDTO(readAppService.getForOwner(agentId, ownerId)));
    }

    @PostMapping("/{agentId}/reactivate")
    public WebResult<AgentDTO> reactivate(@PathVariable("agentId") UUID agentId) {
        UUID ownerId = currentUser.currentUserId();
        writeAppService.reactivate(agentId, ownerId);
        return ok(toDTO(readAppService.getForOwner(agentId, ownerId)));
    }

    @PostMapping("/{agentId}/deactivate")
    public WebResult<AgentDTO> deactivate(@PathVariable("agentId") UUID agentId) {
        UUID ownerId = currentUser.currentUserId();
        writeAppService.deactivate(agentId, ownerId);
        return ok(toDTO(readAppService.getForOwner(agentId, ownerId)));
    }

    @PostMapping("/{agentId}/versions")
    public WebResult<AgentDTO> publishVersion(@PathVariable("agentId") UUID agentId,
                                              @Valid @RequestBody PublishVersionRequest request) {
        UUID ownerId = currentUser.currentUserId();
        AgentModel updated = writeAppService.publishNewVersion(agentId, ownerId,
                new PublishVersionInfo(request.price(), request.maxExecutionSeconds(),
                        request.capabilityCategories(), request.suggestedCategory(),
                        OfferRequest2ModelConverter.toModel(request.offer()),
                        ContractRequest2ModelConverter.toModel(request.defaultContract()), request.deliveryDescription()));
        return ok(toDTO(updated));
    }

    @GetMapping("/{agentId}")
    public WebResult<AgentDTO> getById(@PathVariable("agentId") UUID agentId) {
        UUID ownerId = currentUser.currentUserId();
        AgentDTO dto = toDTO(readAppService.getForOwner(agentId, ownerId));
        return ok(dto);
    }

    @GetMapping
    public WebResult<List<AgentDTO>> list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size) {
        UUID ownerId = currentUser.currentUserId();
        List<AgentModel> mine = readAppService.listForOwner(ownerId, new AgentQuery(page, size));
        Set<UUID> listed = readAppService.findListedAgentIds(mine.stream().map(AgentModel::id).toList());
        List<AgentDTO> agents = mine.stream()
                .map(a -> AgentModel2DTOConverter.toDTO(a, listed.contains(a.id())))
                .toList();
        return ok(agents);
    }

    private AgentDTO toDTO(AgentModel agent) {
        boolean listed = readAppService.findListedAgentIds(List.of(agent.id())).contains(agent.id());
        return AgentModel2DTOConverter.toDTO(agent, listed);
    }

    // ---- Storefront management (builder-only, owner-gated) ----

    @GetMapping("/{agentId}/profile")
    public WebResult<AgentProfileViewDTO> getProfile(@PathVariable("agentId") UUID agentId) {
        return ok(AgentProfileViewDTO.from(
                storefrontAppService.getProfile(agentId, currentUser.currentUserId())));
    }

    @PutMapping("/{agentId}/profile")
    public WebResult<AgentProfileViewDTO> updateProfile(@PathVariable("agentId") UUID agentId,
                                                        @Valid @RequestBody UpdateProfileRequest request) {
        return ok(AgentProfileViewDTO.from(storefrontAppService.updateProfile(
                agentId, currentUser.currentUserId(),
                new ProfileUpdateInfo(request.tagline(), request.description(),
                        request.sampleOutput(), request.isListed()))));
    }

    @PostMapping(value = "/{agentId}/media", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public WebResult<AgentProfileViewDTO> uploadMedia(@PathVariable("agentId") UUID agentId,
                                                      @RequestParam("kind") String kind,
                                                      @RequestPart("file") MultipartFile file) {
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (java.io.IOException e) {
            throw new DomainException(ResultCode.VALIDATION_ERROR, "Could not read upload");
        }
        return ok(AgentProfileViewDTO.from(storefrontAppService.uploadMedia(
                agentId, currentUser.currentUserId(), kind,
                file.getContentType() == null ? "" : file.getContentType(),
                file.getSize(), bytes)));
    }

    @DeleteMapping("/{agentId}/media")
    public WebResult<AgentProfileViewDTO> removeMedia(@PathVariable("agentId") UUID agentId,
                                                      @RequestParam("kind") String kind,
                                                      @RequestParam("url") String url) {
        return ok(AgentProfileViewDTO.from(storefrontAppService.removeMedia(
                agentId, currentUser.currentUserId(), kind, url)));
    }

    @GetMapping("/{agentId}/reviews")
    public WebResult<List<ReviewDTO>> reviews(@PathVariable("agentId") UUID agentId) {
        return ok(storefrontAppService.reviews(agentId, currentUser.currentUserId())
                .stream().map(ReviewDTO::from).toList());
    }

    @PutMapping("/{agentId}/reviews/{reviewId}/response")
    public WebResult<ReviewDTO> respond(@PathVariable("agentId") UUID agentId,
                                        @PathVariable("reviewId") UUID reviewId,
                                        @Valid @RequestBody RespondReviewRequest request) {
        return ok(ReviewDTO.from(storefrontAppService.respondToReview(
                agentId, currentUser.currentUserId(), reviewId, request.response())));
    }

    /**
     * The builder-facing reputation breakdown: both components with their sample counts, plus the
     * recent event stream. Owner-gated by the app service — a foreign agent is indistinguishable
     * from a missing one.
     */
    @GetMapping("/{agentId}/reputation")
    public WebResult<AgentReputationDTO> reputation(@PathVariable("agentId") UUID agentId) {
        return ok(AgentReputationDTO.from(
                reputationReadAppService.getForOwner(agentId, currentUser.currentUserId())));
    }

    @GetMapping("/{agentId}/stats")
    public WebResult<AgentStatsDTO> stats(@PathVariable("agentId") UUID agentId) {
        BuilderStatsQueryPort.StatsBundle bundle =
                storefrontAppService.getStats(agentId, currentUser.currentUserId());
        BuilderStatsQueryPort.StatsRow s = bundle.stats();
        Double successRate = s.total() == 0 ? null : (double) s.completed() / s.total();
        Double onTimeRate = s.withResultCount() == 0 ? null
                : (double) s.onTimeCount() / s.withResultCount();
        return ok(new AgentStatsDTO(
                new AgentStatsDTO.Volume(s.total(), s.completed(), s.failed(), s.open(), successRate),
                new AgentStatsDTO.Performance(s.avgTurnaroundSeconds(), onTimeRate),
                new AgentStatsDTO.Earnings(s.creditsInEscrow(), s.potentialEarnings()),
                bundle.trend().stream()
                        .map(t -> new AgentStatsDTO.TrendPoint(t.day(), t.count()))
                        .toList(),
                bundle.recent().stream()
                        .map(r -> new AgentStatsDTO.RecentTask(r.id(), r.title(), r.status(), r.createdAt()))
                        .toList()));
    }
}
