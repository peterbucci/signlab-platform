-- Only reviewed metadata crosses the catalog boundary. Storage owns all byte locations.
CREATE DOMAIN fingerprint AS text CHECK (VALUE ~ '^[0-9a-f]{64}$');

CREATE TABLE artifact (
    id text PRIMARY KEY CHECK (id ~ '^(processed-)?[0-9a-f]{64}$'),
    kind text NOT NULL CHECK (kind IN ('recording','landmarks','processed','model','checkpoint','report')),
    sha256 fingerprint NOT NULL,
    size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
    origin text,
    permission_id text,
    permitted_uses text[],
    extraction_version text,
    quality text,
    retain_until date,
    CHECK ((kind = 'processed') = (id LIKE 'processed-%'))
);

-- An observation can change without changing the registered digest or prior observations.
CREATE TABLE artifact_check (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    artifact_id text NOT NULL REFERENCES artifact,
    state text NOT NULL CHECK (state IN ('verified','missing','incompatible')),
    checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX latest_check ON artifact_check (artifact_id, seq DESC);

CREATE TABLE dataset (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name text NOT NULL,
    origin text
);
CREATE TABLE dataset_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id uuid NOT NULL REFERENCES dataset,
    manifest_sha256 fingerprint UNIQUE NOT NULL
);
CREATE TABLE capture_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    signer_key text,
    session_key text
);
CREATE TABLE recording (
    id text PRIMARY KEY REFERENCES artifact,
    session_id uuid REFERENCES capture_session
);
CREATE TABLE clip (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id uuid NOT NULL REFERENCES dataset_version,
    ordinal integer NOT NULL CHECK (ordinal >= 0),
    source_key text,
    recording_id text REFERENCES recording,
    session_id uuid REFERENCES capture_session,
    label text,
    UNIQUE (version_id, ordinal)
);
CREATE TABLE extraction (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    clip_id uuid NOT NULL REFERENCES clip,
    artifact_id text NOT NULL REFERENCES artifact,
    extractor_version text,
    quality text,
    UNIQUE (clip_id, artifact_id)
);
CREATE TABLE feature_plan (
    sha256 fingerprint PRIMARY KEY,
    recipe jsonb NOT NULL
);
CREATE TABLE grouped_split (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id uuid NOT NULL REFERENCES dataset_version,
    sha256 fingerprint NOT NULL,
    UNIQUE (version_id, sha256),
    UNIQUE (version_id, id)
);
CREATE TABLE preprocessing (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id uuid NOT NULL REFERENCES dataset_version,
    manifest_sha256 fingerprint NOT NULL UNIQUE,
    plan_sha256 fingerprint NOT NULL REFERENCES feature_plan,
    statistics_sha256 fingerprint,
    split_id uuid,
    code_revision text NOT NULL,
    output_id text NOT NULL UNIQUE REFERENCES artifact,
    FOREIGN KEY (version_id, split_id) REFERENCES grouped_split(version_id, id)
);
CREATE TABLE preprocessing_input (
    preprocessing_id uuid NOT NULL REFERENCES preprocessing,
    extraction_id uuid NOT NULL REFERENCES extraction,
    PRIMARY KEY (preprocessing_id, extraction_id)
);

CREATE TABLE experiment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name text NOT NULL
);
CREATE TABLE experiment_revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    experiment_id uuid NOT NULL REFERENCES experiment,
    revision integer NOT NULL CHECK (revision > 0),
    preprocessing_id uuid REFERENCES preprocessing,
    UNIQUE (experiment_id, revision)
);
CREATE TABLE sweep (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    revision_id uuid NOT NULL REFERENCES experiment_revision,
    display_name text NOT NULL,
    UNIQUE (revision_id, id)
);
CREATE TABLE model_configuration (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sha256 fingerprint NOT NULL UNIQUE,
    settings jsonb NOT NULL
);
CREATE TABLE training_run (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    revision_id uuid NOT NULL REFERENCES experiment_revision,
    sweep_id uuid,
    configuration_id uuid NOT NULL REFERENCES model_configuration,
    display_name text NOT NULL,
    model_key text NOT NULL,
    seed bigint,
    status text NOT NULL CHECK (status IN ('planned','running','succeeded','failed','cancelled')),
    origin text NOT NULL CHECK (origin IN ('archive','studio')),
    record_id text UNIQUE,
    source_run_id text,
    source_revision text,
    source_sha256 fingerprint,
    source_availability text,
    started_at timestamp,
    finished_at timestamp,
    metrics jsonb NOT NULL DEFAULT '{}',
    validity jsonb NOT NULL DEFAULT '{}',
    UNIQUE (origin, source_run_id),
    FOREIGN KEY (revision_id, sweep_id) REFERENCES sweep(revision_id, id),
    CHECK (origin <> 'archive' OR
        (record_id IS NOT NULL AND source_run_id IS NOT NULL AND source_sha256 IS NOT NULL
         AND source_revision IS NOT NULL AND validity @> '{"eligible_for_locked_test":false}')),
    UNIQUE (id, origin)
);
CREATE INDEX run_filters ON training_run (status, model_key, id);
CREATE TABLE attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL REFERENCES training_run,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    UNIQUE (run_id, ordinal)
);
CREATE TABLE checkpoint (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id uuid NOT NULL REFERENCES attempt,
    artifact_id text NOT NULL REFERENCES artifact
);
CREATE TABLE registered_model (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name text NOT NULL,
    checkpoint_id uuid REFERENCES checkpoint,
    bundle_id text NOT NULL REFERENCES artifact,
    compatibility_sha256 fingerprint NOT NULL,
    approved_private boolean NOT NULL DEFAULT false
);
CREATE TABLE evaluation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id uuid NOT NULL REFERENCES registered_model,
    version_id uuid NOT NULL REFERENCES dataset_version,
    scope text NOT NULL CHECK (scope IN ('validation','independent')),
    protocol_sha256 fingerprint NOT NULL,
    metrics jsonb NOT NULL
);
-- A session can reuse an approved bundle without any experiment or training attempt.
CREATE TABLE camera_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id uuid NOT NULL REFERENCES registered_model,
    purpose text NOT NULL CHECK (purpose IN ('recognition','accuracy')),
    started_at timestamptz NOT NULL DEFAULT now(),
    live_metrics jsonb,
    CHECK (purpose = 'accuracy' OR live_metrics IS NULL)
);

-- Identities only. No dispatch state, leasing, retries, progress or execution.
CREATE TABLE execution_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    revision_id uuid NOT NULL REFERENCES experiment_revision,
    stage text NOT NULL CHECK (stage IN ('extraction','preprocessing','training','evaluation')),
    run_id uuid,
    run_origin text GENERATED ALWAYS AS ('studio'::text) STORED,
    FOREIGN KEY (run_id, run_origin) REFERENCES training_run(id, origin),
    CHECK ((stage = 'training') = (run_id IS NOT NULL))
);
