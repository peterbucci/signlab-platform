-- Reviewed aggregates have their own identity. They never imply an independent evaluation.
CREATE TABLE reviewed_report (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    format text NOT NULL,
    sha256 fingerprint UNIQUE NOT NULL,
    scope text NOT NULL CHECK (scope = 'development-only'),
    summary jsonb NOT NULL
);

CREATE VIEW artifact_summary AS
SELECT a.id, a.kind, a.sha256, a.size_bytes, c.state, c.checked_at
FROM artifact a
LEFT JOIN LATERAL (
    SELECT state, checked_at FROM artifact_check
    WHERE artifact_id = a.id ORDER BY seq DESC LIMIT 1
) c ON true;

CREATE VIEW run_summary AS
SELECT r.id, r.display_name, r.origin, r.record_id, r.source_run_id, r.status, r.model_key,
       r.seed, r.source_availability, r.started_at, r.finished_at, r.configuration_id,
       r.revision_id, v.experiment_id, v.preprocessing_id, r.sweep_id, cfg.sha256 AS config_sha256
FROM training_run r JOIN experiment_revision v ON v.id = r.revision_id
JOIN model_configuration cfg ON cfg.id = r.configuration_id;
