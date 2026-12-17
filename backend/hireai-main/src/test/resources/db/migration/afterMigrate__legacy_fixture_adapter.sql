-- Test-only compatibility for pre-V61 SQL fixtures. Never installed by the application.
DO $$ BEGIN
IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema=current_schema()
           AND table_name='agent_versions' AND column_name='default_contract') THEN
    CREATE OR REPLACE FUNCTION test_agent_fixture() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
        IF NEW.default_contract IS NULL AND NEW.output_spec IS NOT NULL THEN
            NEW.default_contract := contract_from_output_spec(NEW.output_spec);
            NEW.delivery_description := NEW.output_spec->>'acceptanceCriteria';
            NEW.offer := coalesce(NEW.offer, offer_from_output_spec(NEW.output_spec));
        END IF;
        RETURN NEW;
    END $f$;
    CREATE OR REPLACE TRIGGER test_agent_fixture BEFORE INSERT ON agent_versions
        FOR EACH ROW EXECUTE FUNCTION test_agent_fixture();
END IF;
END $$;
