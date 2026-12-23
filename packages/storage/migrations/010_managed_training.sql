-- Saved recipe, seed run and leased attempt have different lifetimes.
CREATE TABLE fit_schedule (
    id uuid PRIMARY KEY REFERENCES sweep,
    revision_id uuid NOT NULL,
    ordinal integer NOT NULL,
    build_job uuid NOT NULL,
    request_key uuid NOT NULL UNIQUE,
    selection jsonb NOT NULL,
    FOREIGN KEY (revision_id,id) REFERENCES sweep(revision_id,id),
    FOREIGN KEY (revision_id,ordinal) REFERENCES studio_model_version,
    FOREIGN KEY (revision_id,build_job) REFERENCES prepare_history(revision_id,job_id)
);
CREATE TABLE fit_epoch (
    attempt_id uuid REFERENCES attempt,
    epoch integer CHECK(epoch BETWEEN 1 AND 30),
    metrics jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(attempt_id,epoch)
);
CREATE TABLE fit_result (
    job_id uuid PRIMARY KEY REFERENCES execution_job,
    model_id uuid UNIQUE NOT NULL REFERENCES registered_model,
    manifest jsonb NOT NULL
);
CREATE TRIGGER freeze_schedule BEFORE UPDATE OR DELETE ON fit_schedule
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER freeze_epoch BEFORE UPDATE OR DELETE ON fit_epoch
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER freeze_result BEFORE UPDATE OR DELETE ON fit_result
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER freeze_checkpoint BEFORE UPDATE OR DELETE ON checkpoint
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();

CREATE FUNCTION fit_submit(rev uuid, k uuid, body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    owner_id uuid; src jsonb; cfg model_configuration; schedule fit_schedule;
    j execution_job; sid uuid; rid uuid; n bigint; options jsonb; seeds jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(27,hashtext(k::text));
    SELECT * INTO schedule FROM fit_schedule WHERE request_key=k;
    IF FOUND THEN
        IF schedule.revision_id<>rev OR schedule.selection<>body THEN
            RAISE EXCEPTION 'conflicting_submission' USING ERRCODE='23514';
        END IF;
        RETURN jsonb_build_object('schedule',schedule.id);
    END IF;
    SELECT experiment_id INTO STRICT owner_id FROM experiment_revision WHERE id=rev;
    PERFORM pg_advisory_xact_lock(110,hashtext(owner_id::text));
    src:=model_source(rev);
    SELECT c.* INTO cfg FROM model_configuration c JOIN studio_model_version m ON m.configuration_id=c.id
        WHERE m.revision_id=rev AND m.ordinal=(body->>'ordinal')::int
        AND c.id=(body->>'configuration_id')::uuid AND c.sha256=body->>'sha256';
    IF NOT FOUND OR src IS NULL OR src->>'job' IS DISTINCT FROM body->>'build'
        OR rev<>(SELECT id FROM experiment_revision WHERE experiment_id=owner_id ORDER BY revision DESC LIMIT 1)
        OR cfg.settings#>>'{binding,processed_id}' IS DISTINCT FROM src->>'processed_id'
        OR cfg.settings#>>'{binding,output_sha256}' IS DISTINCT FROM src->>'sha256'
        OR cfg.settings#>>'{binding,order}' IS DISTINCT FROM src#>>'{summary,pins,order}'
        OR cfg.settings#>>'{binding,split}' IS DISTINCT FROM src->>'split'
        OR EXISTS(SELECT FROM execution_job WHERE revision_id=rev AND status IN ('queued','running')) THEN
        RAISE EXCEPTION 'busy_or_incompatible' USING ERRCODE='23514';
    END IF;
    options:=cfg.settings->'training';
    seeds:=options->'seeds';
    IF body->>'seed' IS NOT NULL THEN
        IF NOT (seeds @> jsonb_build_array(body->'seed')) THEN
            RAISE EXCEPTION 'unknown_seed' USING ERRCODE='23514';
        END IF;
        seeds:=jsonb_build_array(body->'seed');
    END IF;
    INSERT INTO sweep(revision_id,display_name) VALUES(rev,'Development training') RETURNING id INTO sid;
    INSERT INTO fit_schedule VALUES(sid,rev,(body->>'ordinal')::int,(src->>'job')::uuid,k,body);
    FOR n IN SELECT value::bigint FROM jsonb_array_elements_text(seeds) LOOP
        INSERT INTO training_run(revision_id,sweep_id,configuration_id,display_name,model_key,seed,
                                 status,origin,validity)
            VALUES(rev,sid,cfg.id,'Development seed '||n,cfg.settings#>>'{architecture,id}',n,
                   'planned','studio','{"eligible_for_locked_test":false,"scope":"validation"}')
            RETURNING id INTO rid;
        INSERT INTO execution_job(revision_id,stage,run_id,request_key,request,status,max_attempts,event_seq)
        VALUES(rev,'training',rid,'fit-'||rid,jsonb_build_object(
            'format','studio-train/1','handler','fit','stage','training','configuration_id',cfg.id,
            'configuration_sha256',cfg.sha256,'processed_id',src->>'processed_id','seed',n,
            'total',options->'epochs','run_id',rid),'queued',2,1) RETURNING * INTO j;
        PERFORM record_transition(j,'submitted');
    END LOOP;
    RETURN jsonb_build_object('schedule',sid);
END
$$;
REVOKE ALL ON FUNCTION fit_submit FROM PUBLIC;

CREATE FUNCTION claim_queue(fitting boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; a job_attempt;
BEGIN
    -- No independent scheduler. Recover a bounded batch even when all tries were used.
    FOR j IN SELECT * FROM execution_job WHERE status='running' AND lease_until<=clock_timestamp()
        AND (request->>'handler'='fit')=fitting
        ORDER BY lease_until,id LIMIT 16 FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM end_attempt(j,'expired');
    END LOOP;
    SELECT * INTO j FROM execution_job WHERE status='queued' AND (request->>'handler'='fit')=fitting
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

REVOKE ALL ON FUNCTION claim_queue FROM PUBLIC;
CREATE OR REPLACE FUNCTION job_claim() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT claim_queue(false)
$$;
CREATE FUNCTION fit_claim() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT claim_queue(true)
$$;
REVOKE ALL ON FUNCTION fit_claim FROM PUBLIC;

CREATE FUNCTION fit_input(target uuid,ticket uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proof jsonb; task jsonb;
BEGIN
    proof:=job_exchange(target,ticket,'inspect');
    IF proof IS NULL OR proof#>>'{request,handler}' IS DISTINCT FROM 'fit' THEN RETURN NULL; END IF;
    SELECT jsonb_build_object('configuration',c.settings,'build',s.build_job,'source',b.request->>'manifest_id')
        INTO task FROM execution_job j JOIN training_run r ON r.id=j.run_id
        JOIN fit_schedule s ON s.id=r.sweep_id JOIN model_configuration c ON c.id=r.configuration_id
        JOIN execution_job b ON b.id=s.build_job JOIN source_offer o ON o.digest=b.request->>'manifest_id'
        WHERE j.id=target AND model_source(j.revision_id)->>'job'=s.build_job::text
        AND o.body#>>'{development,permission}'=c.settings#>>'{binding,permission}';
    IF task IS NULL THEN RAISE EXCEPTION 'input_unavailable' USING ERRCODE='23514'; END IF;
    RETURN task;
END
$$;
REVOKE ALL ON FUNCTION fit_input FROM PUBLIC;

-- Epoch evidence survives the shorter rolling job_progress window. Commit both together.
CREATE FUNCTION fit_record(target uuid,ticket uuid,doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proof jsonb; aid uuid; prior jsonb; n integer:=(doc->>'epoch')::int; answer jsonb;
BEGIN
    proof:=job_exchange(target,ticket,'inspect');
    IF proof IS NULL OR proof#>>'{request,handler}' IS DISTINCT FROM 'fit' THEN RETURN NULL; END IF;
    aid:=(proof->>'attempt_id')::uuid;
    SELECT metrics INTO prior FROM fit_epoch WHERE attempt_id=aid ORDER BY epoch DESC LIMIT 1;
    IF prior=doc THEN RETURN job_status(target); END IF;
    IF n<>coalesce((prior->>'epoch')::int,0)+1 THEN
        RAISE EXCEPTION 'out_of_order' USING ERRCODE='23514';
    END IF;
    INSERT INTO fit_epoch VALUES(aid,n,doc);
    answer:=job_report(target,ticket,n,(proof#>>'{request,total}')::int);
    IF answer IS NULL THEN RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514'; END IF;
    RETURN answer;
END
$$;
REVOKE ALL ON FUNCTION fit_record FROM PUBLIC;

CREATE FUNCTION fit_finish(target uuid,ticket uuid,pin text,nbytes integer,doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    proof jsonb; j execution_job; aid uuid; ck uuid; mid uuid; best jsonb; weights text:=doc->>'checkpoint';
BEGIN
    proof:=job_exchange(target,ticket,'inspect',pin);
    IF proof IS NULL OR proof->>'status'='succeeded' THEN RETURN proof; END IF;
    aid:=(proof->>'attempt_id')::uuid;
    SELECT * INTO STRICT j FROM execution_job WHERE id=target;
    IF j.request->>'handler' IS DISTINCT FROM 'fit' OR doc->'request' IS DISTINCT FROM j.request
        OR doc->>'attempt_id' IS DISTINCT FROM aid::text OR doc->>'job_id' IS DISTINCT FROM target::text
        OR doc->>'build' IS DISTINCT FROM fit_input(target,ticket)->>'build'
        OR doc->'epochs' IS DISTINCT FROM (SELECT jsonb_agg(metrics ORDER BY epoch) FROM fit_epoch WHERE attempt_id=aid) THEN
        RAISE EXCEPTION 'wrong_attempt' USING ERRCODE='23514';
    END IF;
    INSERT INTO artifact(id,kind,sha256,size_bytes,origin) VALUES(weights,'checkpoint',weights,(doc->>'size')::int,'studio')
        ON CONFLICT DO NOTHING;
    IF NOT EXISTS (SELECT FROM artifact WHERE id=weights AND kind='checkpoint' AND sha256=weights AND size_bytes=(doc->>'size')::int) THEN
        RAISE EXCEPTION 'wrong_artifact' USING ERRCODE='23514';
    END IF;
    INSERT INTO artifact(id,kind,sha256,size_bytes,origin) VALUES(pin,'model',pin,nbytes,'studio');
    INSERT INTO artifact_check(artifact_id,state) VALUES(weights,'verified'),(pin,'verified');
    INSERT INTO checkpoint(attempt_id,artifact_id) VALUES(aid,weights) RETURNING id INTO ck;
    -- Only a private version. Camera or export approval is a separate decision.
    INSERT INTO registered_model(display_name,checkpoint_id,bundle_id,compatibility_sha256,approved_private)
        VALUES('Development '||j.run_id,ck,pin,j.request->>'configuration_sha256',false) RETURNING id INTO mid;
    INSERT INTO fit_result VALUES(target,mid,doc);
    best:=(doc->'epochs')->((doc#>>'{epochs,-1,best}')::int-1);
    UPDATE training_run SET metrics=best,source_sha256=doc->>'source',source_revision=doc#>>'{runtime,code}' WHERE id=j.run_id;
    PERFORM end_attempt(j,'succeeded',pin);
    IF j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514'; END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION fit_finish FROM PUBLIC;

CREATE FUNCTION fit_history(rev uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('dataset',(SELECT jsonb_build_object('name',o.body->>'dataset',
        'origin',o.body->>'origin','source',o.digest) FROM source_offer o JOIN studio_revision s ON s.version_id=o.version_id WHERE s.id=rev),
        'runs',coalesce(jsonb_agg(jsonb_build_object(
        'job',job_status(j.id)||jsonb_build_object('created_at',j.created_at),
        'schedule',r.sweep_id,'seed',r.seed,'architecture',r.model_key,'ordinal',s.ordinal,
        'build',s.build_job,'configuration_id',r.configuration_id,'processed_id',pr.processed_id,
        'split',c.settings#>>'{binding,split}','plan',c.settings#>>'{binding,features,plan_sha256}',
        'source',b.request->>'manifest_id','streams',c.settings#>>'{binding,sources}',
        'stream_ids',(SELECT jsonb_agg(i.extraction_id ORDER BY i.extraction_id)
                      FROM preprocessing_input i WHERE i.preprocessing_id=pr.processed_id),
        'configuration_sha256',c.sha256,
        'origin',o.body->>'origin','total',j.request->'total',
        'attempts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'ordinal',a.ordinal,
            'outcome',a.outcome,'started',a.started_at,'ended',a.ended_at,
            'epochs',coalesce((SELECT jsonb_agg(e.metrics ORDER BY e.epoch)
              FROM fit_epoch e WHERE e.attempt_id=a.id),'[]'::jsonb)) ORDER BY a.ordinal DESC)
              FROM job_attempt a WHERE a.job_id=j.id),'[]'::jsonb),
        'model_id',m.id,'checkpoint_id',m.checkpoint_id,'result',f.manifest-'epochs'
    ) ORDER BY j.created_at DESC,j.id DESC),'[]'::jsonb))
    FROM (SELECT * FROM execution_job WHERE revision_id=rev AND request->>'handler'='fit'
        ORDER BY created_at DESC,id DESC LIMIT 64) j JOIN training_run r ON j.run_id=r.id
    JOIN model_configuration c ON r.configuration_id=c.id
    JOIN fit_schedule s ON r.sweep_id=s.id JOIN execution_job b ON b.id=s.build_job
    JOIN prepare_result pr ON pr.job_id=b.id JOIN source_offer o ON o.digest=b.request->>'manifest_id'
    LEFT JOIN fit_result f ON f.job_id=j.id LEFT JOIN registered_model m ON m.id=f.model_id
$$;
REVOKE ALL ON FUNCTION fit_history FROM PUBLIC;
