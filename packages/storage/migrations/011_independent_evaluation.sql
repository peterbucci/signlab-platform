-- Register independent, generated-only datasets separately from development source offers.
CREATE TABLE score_selection (
    job_id uuid PRIMARY KEY REFERENCES execution_job,
    version_id uuid NOT NULL REFERENCES dataset_version,
    model_id uuid NOT NULL REFERENCES registered_model,
    protocol fingerprint NOT NULL,
    frozen jsonb NOT NULL
);
CREATE TABLE score_result (
    job_id uuid PRIMARY KEY REFERENCES score_selection,
    evaluation_id uuid NOT NULL UNIQUE REFERENCES evaluation,
    artifact_id text NOT NULL UNIQUE REFERENCES artifact,
    manifest jsonb NOT NULL
);
CREATE TRIGGER freeze_selection BEFORE UPDATE OR DELETE ON score_selection
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER freeze_score BEFORE UPDATE OR DELETE ON score_result
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER freeze_evaluation BEFORE UPDATE OR DELETE ON evaluation
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();

-- Keep inference in the same single bounded TensorFlow slot as fitting.
CREATE OR REPLACE FUNCTION claim_queue(fitting boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; a job_attempt;
BEGIN
    -- No independent scheduler. Recover a bounded batch even when all tries were used.
    FOR j IN SELECT * FROM execution_job WHERE status='running' AND lease_until<=clock_timestamp()
        AND (request->>'handler' IN ('fit','score'))=fitting
        ORDER BY lease_until,id LIMIT 16 FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM end_attempt(j,'expired');
    END LOOP;
    SELECT * INTO j FROM execution_job WHERE status='queued' AND (request->>'handler' IN ('fit','score'))=fitting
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

CREATE FUNCTION score_source(rev uuid, mid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('fit',jsonb_build_object('configuration',c.settings,
        'build',s.build_job,'source',o.digest),'trained',f.manifest,'bundle',m.bundle_id,
        'checkpoint_id',ck.id,'offer',o.body)
    FROM registered_model m JOIN fit_result f ON f.model_id=m.id
        JOIN checkpoint ck ON ck.id=m.checkpoint_id JOIN attempt a ON a.id=ck.attempt_id
        JOIN execution_job j ON j.id=f.job_id AND j.run_id=a.run_id
        JOIN training_run r ON r.id=j.run_id JOIN model_configuration c ON c.id=r.configuration_id
        JOIN fit_schedule s ON s.id=r.sweep_id JOIN execution_job b ON b.id=s.build_job
        JOIN source_offer o ON o.digest=b.request->>'manifest_id'
        JOIN artifact_summary x ON x.id=ck.artifact_id AND x.state='verified'
        JOIN artifact_summary y ON y.id=m.bundle_id AND y.state='verified'
    WHERE j.revision_id=rev AND j.status='succeeded' AND m.id=mid
        AND ck.artifact_id=f.manifest->>'checkpoint' AND m.bundle_id=j.output_id
        AND f.manifest->'request'=j.request AND f.manifest->>'attempt_id'=a.id::text
        AND c.sha256=m.compatibility_sha256 AND o.body->>'origin'='synthetic'
        AND o.body#>>'{development,permission}'=c.settings#>>'{binding,permission}'
$$;
REVOKE ALL ON FUNCTION score_source FROM PUBLIC;

CREATE FUNCTION score_submit(rev uuid, k uuid, body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; src jsonb; mid uuid:=(body->>'model_id')::uuid;
    vid uuid; did uuid; owner_id uuid; key text:='score-'||k;
BEGIN
    PERFORM pg_advisory_xact_lock(111,hashtext(key));
    SELECT * INTO j FROM execution_job WHERE request_key=key;
    IF FOUND THEN
        IF j.revision_id<>rev OR j.request<>body THEN
            RAISE EXCEPTION 'conflicting_submission' USING ERRCODE='23514';
        END IF;
        RETURN job_status(j.id);
    END IF;
    SELECT experiment_id INTO STRICT owner_id FROM experiment_revision WHERE id=rev;
    PERFORM pg_advisory_xact_lock(110,hashtext(owner_id::text));
    src:=score_source(rev,mid);
    IF src IS NULL OR body->>'handler' IS DISTINCT FROM 'score'
        OR body->>'purpose' IS DISTINCT FROM 'independent-generated'
        OR body->>'revision' IS DISTINCT FROM rev::text
        OR body->>'bundle' IS DISTINCT FROM src->>'bundle'
        OR body->>'checkpoint' IS DISTINCT FROM src#>>'{trained,checkpoint}'
        OR body->>'checkpoint_id' IS DISTINCT FROM src->>'checkpoint_id'
        OR rev<>(SELECT id FROM experiment_revision WHERE experiment_id=owner_id ORDER BY revision DESC LIMIT 1)
        OR EXISTS(SELECT FROM execution_job WHERE revision_id=rev AND status IN ('queued','running')) THEN
        RAISE EXCEPTION 'busy_or_incompatible' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(1111,hashtext(body->>'dataset'));
    SELECT v.id INTO vid FROM dataset_version v JOIN dataset d ON d.id=v.dataset_id
        WHERE v.manifest_sha256=body->>'dataset' AND d.origin='generated-independent';
    IF vid IS NULL THEN
        INSERT INTO dataset(display_name,origin) VALUES(body->>'cohort','generated-independent') RETURNING id INTO did;
        INSERT INTO dataset_version(dataset_id,manifest_sha256) VALUES(did,body->>'dataset') RETURNING id INTO vid;
    END IF;
    INSERT INTO execution_job(revision_id,stage,request_key,request,status,max_attempts,event_seq)
        VALUES(rev,'evaluation',key,body,'queued',2,1) RETURNING * INTO j;
    INSERT INTO score_selection VALUES(j.id,vid,mid,body->>'protocol',body);
    PERFORM record_transition(j,'submitted');
    RETURN job_status(j.id);
END
$$;
REVOKE ALL ON FUNCTION score_submit FROM PUBLIC;

CREATE FUNCTION score_finish(target uuid,ticket uuid,pin text,nbytes integer,doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proof jsonb; j execution_job; sel score_selection; eid uuid;
BEGIN
    proof:=job_exchange(target,ticket,'inspect',pin);
    IF proof IS NULL OR proof->>'status'='succeeded' THEN RETURN proof; END IF;
    SELECT * INTO STRICT j FROM execution_job WHERE id=target;
    SELECT * INTO STRICT sel FROM score_selection WHERE job_id=target;
    IF doc->'request' IS DISTINCT FROM sel.frozen OR sel.frozen<>j.request
        OR doc->>'attempt_id' IS DISTINCT FROM proof->>'attempt_id' OR doc->>'job_id' IS DISTINCT FROM target::text
        OR score_source(j.revision_id,sel.model_id)->>'bundle' IS DISTINCT FROM j.request->>'bundle'
        OR NOT EXISTS(SELECT FROM job_progress WHERE job_id=target AND ordinal=j.attempts
                      AND completed=(j.request->>'total')::int) THEN
        RAISE EXCEPTION 'wrong_attempt' USING ERRCODE='23514';
    END IF;
    INSERT INTO artifact(id,kind,sha256,size_bytes,origin) VALUES(pin,'report',pin,nbytes,'generated-independent');
    INSERT INTO artifact_check(artifact_id,state) VALUES(pin,'verified');
    INSERT INTO evaluation(job_id,model_id,version_id,scope,protocol_sha256,metrics)
        VALUES(target,sel.model_id,sel.version_id,'independent',sel.protocol,doc->'metrics') RETURNING id INTO eid;
    INSERT INTO score_result VALUES(target,eid,pin,doc);
    PERFORM end_attempt(j,'succeeded',pin);
    IF j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514'; END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION score_finish FROM PUBLIC;

-- The paired local workspace may compare across experiments. Never expose examples.
CREATE FUNCTION score_history(rev uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object(
        'job',job_status(j.id)||jsonb_build_object('created_at',j.created_at),
        'experiment',v.name,'selection',j.request,'version_id',s.version_id,
        'seed',r.seed,'architecture',r.model_key,'evaluation_id',f.evaluation_id,'report',f.manifest
    ) ORDER BY j.created_at DESC,j.id DESC),'[]'::jsonb))
    FROM (SELECT * FROM execution_job WHERE request->>'handler'='score'
          AND (revision_id=rev OR (status='succeeded' AND EXISTS(
              SELECT FROM score_result a JOIN score_selection b USING(job_id)
              WHERE b.protocol=execution_job.request->>'protocol' AND b.frozen->>'revision'=rev::text
              AND b.frozen->>'split'=execution_job.request->>'split')))
          ORDER BY (revision_id=rev) DESC,created_at DESC,id DESC LIMIT 128) j
    JOIN studio_revision v ON v.id=j.revision_id JOIN score_selection s ON s.job_id=j.id
    JOIN training_run r ON r.id=(j.request->>'run')::uuid
    LEFT JOIN score_result f ON f.job_id=j.id
$$;
REVOKE ALL ON FUNCTION score_history FROM PUBLIC;

-- Show saved milestones independently of the last attempt. A cancellation cannot erase success.
CREATE OR REPLACE FUNCTION studio_experiments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(w) ORDER BY saved_at DESC),'[]'::jsonb))
    FROM (SELECT DISTINCT ON (r.experiment_id) r.experiment_id,r.revision,s.*,
          EXISTS(SELECT FROM studio_model_version WHERE revision_id=s.id) AS configured,
          EXISTS(SELECT FROM execution_job j JOIN fit_result f ON f.job_id=j.id
              WHERE j.revision_id=s.id) AS trained,
          EXISTS(SELECT FROM execution_job j JOIN score_result f ON f.job_id=j.id
              WHERE j.revision_id=s.id) AS evaluated,
          (SELECT status FROM execution_job j WHERE j.revision_id=s.id AND j.request->>'handler'='score'
              ORDER BY j.created_at DESC LIMIT 1) AS scoring,
        (SELECT jsonb_build_object('id',j.id,'status',j.status,'failed',f.ordinals)
            FROM execution_job j LEFT JOIN clip_failure f ON j.id=f.job_id
            WHERE j.revision_id=s.id AND j.stage='extraction' ORDER BY j.created_at DESC LIMIT 1) AS job,
        (SELECT CASE WHEN j.status='succeeded' AND j.request->>'handler'='preview' THEN 'previewed'
                     WHEN j.status='succeeded' THEN 'registered' ELSE j.status END
            FROM prepare_history h JOIN execution_job j ON h.job_id=j.id
            WHERE h.revision_id=s.id ORDER BY j.created_at DESC LIMIT 1) AS preparing
        FROM studio_revision s JOIN experiment_revision r ON r.id=s.id
        ORDER BY r.experiment_id,r.revision DESC) w
$$;
