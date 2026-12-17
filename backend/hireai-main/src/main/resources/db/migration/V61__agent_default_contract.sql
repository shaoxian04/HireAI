-- Keep historical output_spec intact. No trigger derives new declarations from it.
DROP TRIGGER trg_agent_versions_default_offer ON agent_versions;
DROP FUNCTION agent_versions_default_offer();
ALTER TABLE agent_versions ALTER COLUMN output_spec DROP NOT NULL,
    ADD COLUMN default_contract jsonb,
    ADD COLUMN delivery_description text;

DO $$
DECLARE v record; c jsonb; s text;
BEGIN
    FOR v IN SELECT id, output_spec, offer FROM agent_versions LOOP
        BEGIN
            c := contract_from_output_spec(v.output_spec);
            s := c #>> '{params,schema}';
            IF s IS NOT NULL AND (length(s) > 5000 OR jsonb_typeof(s::jsonb) <> 'object') THEN
                RAISE EXCEPTION 'expected a JSON Schema object';
            END IF;
            IF NOT EXISTS (
                SELECT FROM jsonb_array_elements(v.offer->'terms') t
                WHERE t->>'template' = c->>'template' AND t->>'version' = c->>'version'
                AND (s IS NULL OR t #>> '{params,schema,any}' = 'true'
                     OR (t #> '{params,schema,oneOf}') ? s)
            ) THEN RAISE EXCEPTION 'default not covered by Offer'; END IF;
            UPDATE agent_versions SET default_contract = c,
                delivery_description = v.output_spec->>'acceptanceCriteria' WHERE id = v.id;
        EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'Invalid legacy agent version %. Repair schema/Offer before retrying migration (%).', v.id, SQLERRM;
        END;
    END LOOP;
END $$;
ALTER TABLE agent_versions ALTER COLUMN default_contract SET NOT NULL,
    ADD CONSTRAINT default_contract_no_purchase CHECK (NOT (default_contract ?| ARRAY['aiReview','policy']));
COMMENT ON COLUMN agent_versions.output_spec IS 'Historical only. The default is default_contract.';

-- Compatibility projection for storefront and candidate readers.
CREATE FUNCTION agent_delivery(c jsonb, description text) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_strip_nulls(jsonb_build_object('format', definition->>'outputShape',
        'schema', c #>> '{params,schema}', 'acceptanceCriteria', description,
        'defaultContract', c))
    FROM contract_templates WHERE template_key = c->>'template' AND version = (c->>'version')::integer
$$;
