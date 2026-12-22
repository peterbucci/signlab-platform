CREATE VIEW run_evidence AS
SELECT id, source_revision, source_sha256, metrics, validity FROM training_run;

CREATE VIEW dataset_summary AS
SELECT v.id AS version_id, v.dataset_id, d.display_name, v.manifest_sha256 AS source_sha256,
       p.id AS preprocessing_id, p.manifest_sha256, p.plan_sha256, p.statistics_sha256,
       p.output_id, p.code_revision, s.sha256 AS split_sha256
FROM dataset_version v JOIN dataset d ON d.id = v.dataset_id
JOIN preprocessing p ON p.version_id = v.id
LEFT JOIN grouped_split s ON s.id = p.split_id;

ALTER TABLE training_run ADD UNIQUE (revision_id, id);
ALTER TABLE execution_job ADD FOREIGN KEY (revision_id, run_id) REFERENCES training_run(revision_id, id);
ALTER TABLE execution_job ADD UNIQUE (id, run_id);
ALTER TABLE attempt ADD COLUMN job_id uuid;
ALTER TABLE attempt ADD FOREIGN KEY (job_id, run_id) REFERENCES execution_job(id, run_id);
ALTER TABLE extraction ADD COLUMN job_id uuid REFERENCES execution_job;
ALTER TABLE preprocessing ADD COLUMN job_id uuid REFERENCES execution_job;
ALTER TABLE evaluation ADD COLUMN job_id uuid REFERENCES execution_job;

CREATE FUNCTION require_approved_bundle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM registered_model m JOIN artifact_summary a ON a.id = m.bundle_id
        WHERE m.id = NEW.model_id AND m.approved_private AND a.kind = 'model'
          AND a.state = 'verified'
    ) THEN
        RAISE EXCEPTION 'unavailable_private_model' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER camera_approval BEFORE INSERT OR UPDATE OF model_id ON camera_session
FOR EACH ROW EXECUTE FUNCTION require_approved_bundle();
