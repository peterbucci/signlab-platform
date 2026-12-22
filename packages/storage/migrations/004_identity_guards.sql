-- Protect evidence even when a future writer bypasses the import helpers.
CREATE FUNCTION immutable_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'immutable_reference' USING ERRCODE = '23514';
END
$$;

CREATE TRIGGER archive_read_only BEFORE UPDATE OR DELETE ON training_run
FOR EACH ROW WHEN (OLD.origin = 'archive') EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER config_read_only BEFORE UPDATE ON model_configuration
FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER artifact_identity BEFORE UPDATE OF id, kind, sha256, size_bytes ON artifact
FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER version_identity BEFORE UPDATE ON dataset_version
FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER preprocessing_identity BEFORE UPDATE ON preprocessing
FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER model_identity BEFORE UPDATE OF id, checkpoint_id, bundle_id, compatibility_sha256
ON registered_model FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER camera_identity BEFORE UPDATE OF id, model_id, purpose ON camera_session
FOR EACH ROW EXECUTE FUNCTION immutable_reference();

CREATE FUNCTION check_extraction_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM extraction e JOIN clip c ON c.id = e.clip_id
        JOIN preprocessing p ON p.version_id = c.version_id
        WHERE e.id = NEW.extraction_id AND p.id = NEW.preprocessing_id
    ) THEN
        RAISE EXCEPTION 'incompatible_source_version' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER same_source BEFORE INSERT OR UPDATE ON preprocessing_input
FOR EACH ROW EXECUTE FUNCTION check_extraction_lineage();

CREATE FUNCTION reject_archive_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM training_run WHERE revision_id = NEW.revision_id AND origin = 'archive') THEN
        RAISE EXCEPTION 'historical_revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER no_archive_job BEFORE INSERT OR UPDATE OF revision_id ON execution_job
FOR EACH ROW EXECUTE FUNCTION reject_archive_job();
