package com.hireai.infrastructure.repository.offering.agent;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Spring Data JPA repository for agent-version rows. Internal to infrastructure. */
public interface AgentVersionJpaRepository extends JpaRepository<AgentVersionDO, UUID> {

    /** Loads the current ACTIVE version of an agent (the routable contract). */
    Optional<AgentVersionDO> findByAgentIdAndStatus(UUID agentId, String status);

    /**
     * Bulk status transition (e.g. demote ACTIVE -> DEPRECATED) for one agent. Direct SQL UPDATE:
     * executes synchronously at call time, so during publish the prior ACTIVE row is DEPRECATED in
     * the DB BEFORE the new ACTIVE row is inserted — the partial-unique index never sees two ACTIVE
     * rows. flushAutomatically/clearAutomatically keep the persistence context consistent.
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("UPDATE AgentVersionDO v SET v.status = :to WHERE v.agentId = :agentId AND v.status = :from")
    int updateStatus(@Param("agentId") UUID agentId, @Param("from") String from, @Param("to") String to);

    /**
     * Routed selection and failover candidates: the shared eligible set ({@link MatchCandidateSql}:
     * ACTIVE, listed storefront, category, client deadline) within budget, each with its similarity to
     * {@code taskVector} (pgvector text of the task vector, null = none) of model
     * {@code embeddingModel}. Returns the columns needed to build an AgentCandidate. The order is irrelevant; the ranking domain service decides.
     */
    @Query(value = """
            SELECT v.agent_id            AS agent_id,
                   v.id                  AS agent_version_id,
                   v.capability_categories AS capability_categories,
                   v.price               AS price,
                   v.webhook_url         AS webhook_url,
                   v.max_execution_seconds AS max_execution_seconds,
                   a.reputation_score    AS reputation_score,
                   agent_delivery(v.default_contract, v.delivery_description)         AS output_spec,
                   v.offer               AS offer,
            """ + MatchCandidateSql.LOAD_COLUMNS + MatchCandidateSql.ELIGIBLE_FROM + """
              AND v.price <= :maxPrice
            ORDER BY a.reputation_score DESC
            """, nativeQuery = true)
    List<AgentCandidateRow> findActiveCandidates(@Param("category") String category,
                                                 @Param("maxPrice") BigDecimal maxPrice,
                                                 @Param("longestExecutionSeconds") Long longestExecutionSeconds,
                                                 @Param("taskVector") String taskVector,
                                                 @Param("embeddingModel") String embeddingModel);

    /**
     * Looks up a single ACTIVE agent version by its id. Returns the same columns as
     * {@link #findActiveCandidates} so the same row-to-AgentCandidate mapping applies.
     * Filters: agent must be ACTIVE and the version must be the current version for the agent.
     */
    @Query(value = """
            SELECT v.agent_id            AS agent_id,
                   v.id                  AS agent_version_id,
                   v.capability_categories AS capability_categories,
                   v.price               AS price,
                   v.webhook_url         AS webhook_url,
                   v.max_execution_seconds AS max_execution_seconds,
                   a.reputation_score    AS reputation_score,
                   agent_delivery(v.default_contract, v.delivery_description)         AS output_spec,
                   v.offer               AS offer,
                   v.max_concurrent      AS max_concurrent,
                   (SELECT COUNT(*) FROM tasks t
                      JOIN agent_versions av ON av.id = t.agent_version_id
                     WHERE av.agent_id = a.id
                       AND t.status IN ('QUEUED','EXECUTING'))            AS in_flight,
                   (SELECT COUNT(*) FROM tasks t
                      JOIN agent_versions av ON av.id = t.agent_version_id
                     WHERE av.agent_id = a.id
                       AND t.status IN ('RESOLVED','FAILED','TIMED_OUT','SPEC_VIOLATION')) AS sample_count,
                   CAST(NULL AS double precision)                         AS similarity
            FROM agent_versions v
            JOIN agents a ON a.id = v.agent_id AND a.current_version_id = v.id
            WHERE v.id = :versionId
              AND a.status = 'ACTIVE'
            """, nativeQuery = true)
    Optional<AgentCandidateRow> findCandidateByVersionId(@Param("versionId") UUID versionId);

    /**
     * Owner id of the agent that owns this version. No status filter — settlement must
     * resolve the payee even if the agent was deactivated after executing the task.
     */
    @Query(value = """
            SELECT a.owner_id
            FROM agent_versions v
            JOIN agents a ON a.id = v.agent_id
            WHERE v.id = :versionId
            """, nativeQuery = true)
    Optional<UUID> findOwnerByVersionId(@Param("versionId") UUID versionId);

    /**
     * Agent id + owner id in one query, for the reputation emission sites: they need the agent to
     * credit and the owner to compare against the task's client (L1 self-dealing exclusion). Same
     * deliberate absence of a status filter as {@link #findOwnerByVersionId}.
     */
    @Query(value = """
            SELECT a.id AS agent_id, a.owner_id AS owner_id
            FROM agent_versions v
            JOIN agents a ON a.id = v.agent_id
            WHERE v.id = :versionId
            """, nativeQuery = true)
    Optional<ReputationTargetRow> findReputationTargetByVersionId(@Param("versionId") UUID versionId);

    interface ReputationTargetRow {
        UUID getAgentId();
        UUID getOwnerId();
    }

    /** Projection for the candidate query; mapped to the domain AgentCandidate in the impl. */
    interface AgentCandidateRow {
        UUID getAgentId();
        UUID getAgentVersionId();
        String[] getCapabilityCategories();
        BigDecimal getPrice();
        String getWebhookUrl();
        int getMaxExecutionSeconds();
        BigDecimal getReputationScore();
        String getOutputSpec();
        /** The version's Offer as stored (V39 shape). */
        String getOffer();
        Integer getMaxConcurrent();
        Long getInFlight();
        Long getSampleCount();
        /** Raw cosine similarity to the task text; null without both vectors (and for pinned lookups). */
        Double getSimilarity();
    }
}
