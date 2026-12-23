-- Existing identity-only rows have no request and must never become claimable.
ALTER TABLE execution_job DROP CONSTRAINT execution_job_stage_check,
    ADD CHECK (stage IN ('extraction','preprocessing','training','evaluation','export')),
    ADD COLUMN request_key text UNIQUE CHECK (request_key ~ '^[A-Za-z0-9_-]{1,96}$'),
    ADD COLUMN request jsonb CHECK (octet_length(request::text) <= 4096),
    ADD COLUMN status text NOT NULL DEFAULT 'legacy'
        CHECK (status IN ('legacy','queued','running','succeeded','cancelled','failed')),
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ADD COLUMN attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN max_attempts integer NOT NULL DEFAULT 1 CHECK (max_attempts BETWEEN 1 AND 3),
    ADD COLUMN lease_until timestamptz,
    ADD COLUMN output_id text UNIQUE REFERENCES artifact,
    ADD COLUMN event_seq bigint NOT NULL DEFAULT 0,
    ADD CHECK (attempts BETWEEN 0 AND max_attempts),
    ADD CHECK ((status = 'running') = (lease_until IS NOT NULL)),
    ADD CHECK ((status = 'succeeded') = (output_id IS NOT NULL)),
    ADD CHECK ((status = 'legacy') = (request_key IS NULL)),
    ADD CHECK ((status = 'legacy') = (request IS NULL)),
    ADD CHECK (request->>'stage' = stage);
CREATE INDEX job_waiting ON execution_job(created_at,id) WHERE status='queued';
CREATE INDEX job_expiry ON execution_job(lease_until) WHERE status='running';
CREATE UNIQUE INDEX one_job_per_run ON execution_job(run_id) WHERE request IS NOT NULL;
CREATE TRIGGER pinned_job BEFORE UPDATE OF id, revision_id, stage, run_id, request_key,
    request, max_attempts ON execution_job FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER final_job BEFORE UPDATE OR DELETE ON execution_job
    FOR EACH ROW WHEN (OLD.status IN ('succeeded','failed','cancelled'))
    EXECUTE FUNCTION immutable_reference();

-- Every stage has execution attempts. Only training also creates #19 checkpoint anchors.
CREATE TABLE job_attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id uuid NOT NULL REFERENCES execution_job,
    ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 3),
    token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    heartbeat_at timestamptz,
    ended_at timestamptz,
    outcome text CHECK (outcome IN
        ('expired','cancelled','transient','invalid_output','handler_error','succeeded')),
    UNIQUE (job_id, ordinal),
    CHECK ((ended_at IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX one_active_attempt ON job_attempt(job_id) WHERE ended_at IS NULL;

CREATE TABLE job_event (
    job_id uuid NOT NULL REFERENCES execution_job,
    seq bigint NOT NULL,
    ordinal integer,
    kind text NOT NULL CHECK (kind IN ('submitted','claimed','expired','cancelled',
        'transient','invalid_output','handler_error','succeeded')),
    status text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (job_id,seq),
    FOREIGN KEY (job_id,ordinal) REFERENCES job_attempt(job_id,ordinal)
);
CREATE TRIGGER immutable_event BEFORE UPDATE OR DELETE ON job_event
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();

-- All callers already hold the job row. Per-job cursors have commit order.
CREATE FUNCTION record_transition(j execution_job, reason text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO job_event(job_id,seq,ordinal,kind,status)
        VALUES (j.id,j.event_seq,nullif(j.attempts,0),reason,j.status);
    IF j.run_id IS NOT NULL THEN
        UPDATE training_run SET
            status=CASE WHEN j.status='queued' THEN 'planned' ELSE j.status END,
            started_at=CASE WHEN reason='claimed'
                THEN coalesce(started_at,clock_timestamp() AT TIME ZONE 'UTC') ELSE started_at END,
            finished_at=CASE WHEN j.status IN ('cancelled','succeeded','failed')
                THEN clock_timestamp() AT TIME ZONE 'UTC' END
        WHERE id=j.run_id AND origin='studio';
    END IF;
END
$$;
REVOKE ALL ON FUNCTION record_transition FROM PUBLIC;

CREATE FUNCTION job_status(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('job_id',id,'stage',stage,'status',status,'run_id',run_id,
        'attempts',attempts,'max_attempts',max_attempts,'event_seq',event_seq,
        'output_id',output_id,'lease_until',lease_until)
    FROM execution_job WHERE id=target AND request IS NOT NULL
$$;
REVOKE ALL ON FUNCTION job_status FROM PUBLIC;

CREATE FUNCTION job_submit(k text, body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    j execution_job;
    -- Reserved synthetic namespace. Never follow a caller-supplied research reference.
    rev CONSTANT uuid := 'b220aa39-abcf-4ea3-8760-235266533d92';
    exp CONSTANT uuid := 'f17904c7-67b8-43a3-8d5c-03d1d61ceac0';
    cfg uuid;
    training uuid;
    settings jsonb;
    fingerprint_value text;
BEGIN
    IF body->>'format' IS DISTINCT FROM 'signlab-job/1'
        OR body->>'handler' IS DISTINCT FROM 'synthetic' THEN
        RAISE EXCEPTION 'unsupported_handler' USING ERRCODE='23514';
    END IF;
    -- Serialize equal keys before creating any training identities.
    PERFORM pg_advisory_xact_lock(20,hashtext(k));
    SELECT * INTO j FROM execution_job WHERE request_key=k;
    IF FOUND THEN
        IF j.request <> body THEN
            RAISE EXCEPTION 'different_submission' USING ERRCODE='23505';
        END IF;
        RETURN job_status(j.id);
    END IF;
    INSERT INTO experiment(id,display_name) VALUES (exp,'Synthetic queue checks')
        ON CONFLICT (id) DO NOTHING;
    INSERT INTO experiment_revision(id,experiment_id,revision) VALUES (rev,exp,1)
        ON CONFLICT (id) DO NOTHING;
    IF NOT EXISTS (SELECT FROM experiment_revision WHERE id=rev AND experiment_id=exp
                   AND preprocessing_id IS NULL) THEN
        RAISE EXCEPTION 'fixture_conflict' USING ERRCODE='23514';
    END IF;
    IF body->>'stage'='training' THEN
        settings := body - 'seed' - 'max_attempts';
        fingerprint_value := encode(sha256(convert_to(settings::text,'UTF8')),'hex');
        INSERT INTO model_configuration(sha256,settings) VALUES (fingerprint_value,settings)
            ON CONFLICT (sha256) DO NOTHING;
        SELECT id INTO STRICT cfg FROM model_configuration WHERE sha256=fingerprint_value;
        INSERT INTO training_run(revision_id,configuration_id,display_name,model_key,seed,
                                 status,origin,validity)
            VALUES (rev,cfg,'Synthetic training check','synthetic',(body->>'seed')::bigint,
                    'planned','studio','{"eligible_for_locked_test":false}')
            RETURNING id INTO training;
    END IF;
    INSERT INTO execution_job(revision_id,stage,run_id,request_key,request,status,max_attempts,event_seq)
        VALUES (rev,body->>'stage',training,k,body,'queued',(body->>'max_attempts')::int,1)
        RETURNING * INTO j;
    PERFORM record_transition(j,'submitted');
    RETURN job_status(j.id);
END
$$;
REVOKE ALL ON FUNCTION job_submit FROM PUBLIC;

-- Private helper, called under the job lock. Transient failures and crashes consume a try.
CREATE FUNCTION end_attempt(j execution_job, reason text, artifact_key text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE job_attempt SET ended_at=clock_timestamp(),outcome=reason
        WHERE job_id=j.id AND ordinal=j.attempts AND ended_at IS NULL;
    UPDATE execution_job SET lease_until=NULL, output_id=artifact_key, event_seq=event_seq+1,
        status=CASE WHEN reason IN ('succeeded','cancelled') THEN reason
                    WHEN reason IN ('expired','transient') AND attempts<max_attempts THEN 'queued'
                    ELSE 'failed' END
        WHERE id=j.id RETURNING * INTO j;
    PERFORM record_transition(j,reason);
END
$$;
REVOKE ALL ON FUNCTION end_attempt FROM PUBLIC;

CREATE FUNCTION job_cancel(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job;
BEGIN
    SELECT * INTO j FROM execution_job WHERE id=target FOR UPDATE;
    IF j.status IN ('queued','running') THEN
        PERFORM end_attempt(j,'cancelled');
    END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION job_cancel FROM PUBLIC;

CREATE FUNCTION job_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; a job_attempt;
BEGIN
    -- No independent scheduler. Recover a bounded batch even when all tries were used.
    FOR j IN SELECT * FROM execution_job WHERE status='running' AND lease_until<=clock_timestamp()
        ORDER BY lease_until,id LIMIT 16 FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM end_attempt(j,'expired');
    END LOOP;
    SELECT * INTO j FROM execution_job WHERE status='queued'
        ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE execution_job SET status='running',attempts=attempts+1,event_seq=event_seq+1,
        lease_until=clock_timestamp()+interval '15 seconds'
        WHERE id=j.id RETURNING * INTO j;
    INSERT INTO job_attempt(job_id,ordinal) VALUES (j.id,j.attempts) RETURNING * INTO a;
    IF j.run_id IS NOT NULL THEN
        INSERT INTO attempt(id,run_id,ordinal,job_id) VALUES (a.id,j.run_id,a.ordinal,j.id);
    END IF;
    PERFORM record_transition(j,'claimed');
    RETURN jsonb_build_object('job_id',j.id,'attempt_id',a.id,'token',a.token,'request',j.request);
END
$$;
REVOKE ALL ON FUNCTION job_claim FROM PUBLIC;

-- Validate ownership again after file verification, under the same lock as cancellation.
CREATE FUNCTION job_exchange(target uuid, ticket uuid, action text,
                             digest text DEFAULT NULL, bytes_count integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; a job_attempt;
BEGIN
    SELECT * INTO j FROM execution_job WHERE id=target FOR UPDATE;
    SELECT * INTO a FROM job_attempt WHERE job_id=target AND ordinal=j.attempts AND token=ticket;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF j.status='succeeded' AND action IN ('inspect','succeeded') AND digest=j.output_id THEN
        RETURN job_status(target);
    END IF;
    IF j.status<>'running' OR j.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
    IF action='inspect' THEN
        RETURN jsonb_build_object('attempt_id',a.id,'request',j.request);
    ELSIF action='heartbeat' THEN
        UPDATE job_attempt SET heartbeat_at=clock_timestamp() WHERE id=a.id;
        UPDATE execution_job SET lease_until=clock_timestamp()+interval '15 seconds' WHERE id=target;
    ELSIF action IN ('transient','invalid_output','handler_error') THEN
        PERFORM end_attempt(j,action);
    ELSIF action='succeeded' THEN
        IF bytes_count NOT BETWEEN 1 AND 4096 THEN
            RAISE EXCEPTION 'bad_size' USING ERRCODE='23514';
        END IF;
        INSERT INTO artifact(id,kind,sha256,size_bytes,origin)
            VALUES (digest,'report',digest,bytes_count,'synthetic');
        INSERT INTO artifact_check(artifact_id,state) VALUES (digest,'verified');
        PERFORM end_attempt(j,action,digest);
    ELSE
        RAISE EXCEPTION 'unknown_action' USING ERRCODE='23514';
    END IF;
    -- A blocked write may have consumed the rest of the original lease. Roll back everything.
    IF j.lease_until<=clock_timestamp() THEN
        RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514';
    END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION job_exchange FROM PUBLIC;
