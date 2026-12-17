package com.hireai.infrastructure.repository.offering.catalogue;

import com.hireai.application.biz.acceptance.AcceptanceJsonMapper;
import com.hireai.application.port.query.MatchPreviewQueryPort;
import com.hireai.domain.biz.offering.embedding.info.TextVector;
import com.hireai.infrastructure.repository.offering.embedding.PgVectors;
import com.hireai.infrastructure.repository.offering.agent.MatchCandidateSql;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Array;
import java.sql.SQLException;
import java.sql.Types;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * JDBC implementation of {@link MatchPreviewQueryPort}. Mirrors the catalogue card projection
 * (agents + agent_profiles + agent_versions) over the same eligible set routed selection uses
 * ({@link MatchCandidateSql}: ACTIVE, listed, category, client deadline), plus the load columns the matcher scores.
 * No price filter: the app service partitions by budget (shortlist vs near-misses). Category is
 * lowercased before binding (categories are stored lowercase).
 */
@Repository
public class JdbcMatchPreviewQueryDao implements MatchPreviewQueryPort {

    private static final String SQL = """
            SELECT a.id                    AS agent_id,
                   v.id                    AS agent_version_id,
                   a.name                  AS agent_name,
                   p.tagline               AS tagline,
                   p.logo_url              AS logo_url,
                   v.price                 AS price,
                   a.reputation_score      AS reputation_score,
                   a.reliability_sum       AS reliability_sum,
                   a.reliability_count     AS reliability_count,
                   v.capability_categories AS capability_categories,
                   agent_delivery(v.default_contract, v.delivery_description)::text     AS output_spec_json,
                   agent_delivery(v.default_contract, v.delivery_description)->>'format' AS output_format,
                   v.offer::text           AS offer_json,
                   v.webhook_url           AS webhook_url,
                   v.max_execution_seconds AS max_execution_seconds,
            """ + MatchCandidateSql.LOAD_COLUMNS + MatchCandidateSql.ELIGIBLE_FROM;

    private final NamedParameterJdbcTemplate jdbc;
    private final AcceptanceJsonMapper acceptanceJsonMapper;

    public JdbcMatchPreviewQueryDao(NamedParameterJdbcTemplate jdbc, AcceptanceJsonMapper acceptanceJsonMapper) {
        this.jdbc = jdbc;
        this.acceptanceJsonMapper = acceptanceJsonMapper;
    }

    @Override
    public List<ShortlistCandidateRow> findBookableCandidates(String category, Long longestExecutionSeconds,
                                                              TextVector taskVector) {
        var params = new MapSqlParameterSource()
                .addValue("category", category == null ? "" : category.trim().toLowerCase(Locale.ROOT))
                .addValue("longestExecutionSeconds", longestExecutionSeconds, Types.BIGINT)
                .addValue("taskVector", taskVector == null
                        ? MatchCandidateSql.NO_VECTOR : PgVectors.toLiteral(taskVector.vector()))
                .addValue("embeddingModel", taskVector == null ? MatchCandidateSql.NO_VECTOR : taskVector.model());
        return jdbc.query(SQL, params, (rs, i) -> new ShortlistCandidateRow(
                rs.getObject("agent_id", UUID.class),
                rs.getObject("agent_version_id", UUID.class),
                rs.getString("agent_name"),
                rs.getString("tagline"),
                rs.getString("logo_url"),
                rs.getBigDecimal("price"),
                rs.getBigDecimal("reputation_score"),
                rs.getBigDecimal("reliability_sum"),
                rs.getLong("reliability_count"),
                stringList(rs.getArray("capability_categories")),
                rs.getString("output_spec_json"),
                rs.getString("output_format"),
                rs.getString("webhook_url"),
                rs.getInt("max_execution_seconds"),
                rs.getInt("max_concurrent"),
                rs.getLong("in_flight"),
                rs.getLong("sample_count"),
                rs.getObject("similarity", Double.class),
                acceptanceJsonMapper.offerFromJson(rs.getString("offer_json"))));
    }

    private static List<String> stringList(Array array) throws SQLException {
        return array == null ? List.of() : List.of((String[]) array.getArray());
    }
}
