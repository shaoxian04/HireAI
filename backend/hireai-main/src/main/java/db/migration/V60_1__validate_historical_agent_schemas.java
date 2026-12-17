package db.migration;

import com.hireai.infrastructure.adjudication.NetworkntSchemaValidator;
import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/** Fail before converting historical declarations. Never print a schema or alter an existing Offer. */
public class V60_1__validate_historical_agent_schemas extends BaseJavaMigration {
    @Override
    public void migrate(Context context) throws Exception {
        var validator = new NetworkntSchemaValidator();
        try (var statement = context.getConnection().createStatement();
             var rows = statement.executeQuery("""
                     SELECT id, output_spec->>'schema' AS schema_text
                     FROM agent_versions
                     WHERE output_spec->>'format' = 'JSON' AND output_spec->>'schema' IS NOT NULL
                     """)) {
            while (rows.next()) {
                String schema = rows.getString("schema_text");
                if (!schema.isBlank() && validator.problemWith(schema).isPresent()) {
                    throw new FlywayException("Invalid legacy JSON Schema on agent version " + rows.getObject("id")
                            + ". Correct the historical declaration and corresponding Offer before retrying.");
                }
            }
        }
    }
}
