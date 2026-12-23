-- A revision may have several ordered plans and multiple attempts at each build.
-- The committed preview pins the inputs, code and eligible split for a later build.
CREATE TABLE prepare_task (
    job_id uuid PRIMARY KEY REFERENCES execution_job,
    plan_sha256 fingerprint NOT NULL REFERENCES feature_plan,
    inputs jsonb NOT NULL
);
CREATE TABLE prepare_history (
    revision_id uuid REFERENCES studio_revision,
    job_id uuid REFERENCES prepare_task,
    PRIMARY KEY(revision_id,job_id)
);
CREATE TABLE prepare_result (
    job_id uuid PRIMARY KEY REFERENCES prepare_task,
    receipt fingerprint UNIQUE NOT NULL REFERENCES artifact,
    signature fingerprint NOT NULL,
    summary jsonb NOT NULL,
    processed_id uuid REFERENCES preprocessing
);
CREATE TRIGGER plan_pinned BEFORE UPDATE OR DELETE ON feature_plan
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER recipe_pinned BEFORE UPDATE OR DELETE ON prepare_task
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER result_pinned BEFORE UPDATE OR DELETE ON prepare_result
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TRIGGER history_pinned BEFORE UPDATE OR DELETE ON prepare_history
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();

CREATE FUNCTION carry_preparation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent uuid;
BEGIN
    IF NEW.reuse_job IS NULL THEN RETURN NEW; END IF;
    SELECT coalesce(NEW.copied_from,prior.id) INTO parent
        FROM experiment_revision curr LEFT JOIN experiment_revision prior
        ON curr.experiment_id=prior.experiment_id AND curr.revision=prior.revision+1
        WHERE curr.id=NEW.id;
    -- Snapshot successful work only. Later jobs in the original never enter this copy.
    INSERT INTO prepare_history
        SELECT NEW.id,h.job_id FROM prepare_history h JOIN execution_job j ON j.id=h.job_id
        JOIN studio_revision s ON h.revision_id=s.id
        WHERE h.revision_id=parent AND j.status='succeeded'
          AND s.streams=NEW.streams AND j.request->>'batch'=NEW.reuse_job::text;
    RETURN NEW;
END
$$;
CREATE TRIGGER inherit_verified AFTER INSERT ON studio_revision
    FOR EACH ROW EXECUTE FUNCTION carry_preparation();

-- Extraction selection remains independent of later stage jobs on the same revision.
CREATE OR REPLACE FUNCTION studio_submit(rev uuid, k text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s studio_revision; o source_offer; j execution_job; body jsonb; e uuid;
BEGIN
    SELECT experiment_id INTO e FROM experiment_revision WHERE id=rev;
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    SELECT * INTO j FROM execution_job WHERE request_key=k;
    IF FOUND THEN
        IF j.revision_id<>rev THEN RAISE EXCEPTION 'wrong_key' USING ERRCODE='23514'; END IF;
        RETURN job_status(j.id);
    END IF;
    SELECT * INTO s FROM studio_revision WHERE id=rev;
    SELECT * INTO o FROM source_offer WHERE version_id=s.version_id;
    IF NOT FOUND OR cardinality(s.streams)=0 OR s.reuse_job IS NOT NULL OR
       rev<>(SELECT id FROM experiment_revision WHERE experiment_id=e ORDER BY revision DESC LIMIT 1) THEN
       RAISE EXCEPTION 'stale_stage' USING ERRCODE='23514';
    END IF;
    SELECT * INTO j FROM execution_job WHERE revision_id=rev AND stage='extraction' AND status IN ('queued','running','succeeded');
    IF FOUND THEN RETURN job_status(j.id); END IF;
    body:=jsonb_build_object('format','studio-extract/1','handler',o.body->>'route','stage','extraction',
        'streams',s.streams,'manifest_id',o.digest,'total',jsonb_array_length(o.body->'clips'));
    INSERT INTO execution_job(revision_id,stage,request_key,request,status,max_attempts,event_seq)
        VALUES(rev,'extraction',k,body,'queued',2,1) RETURNING * INTO j;
    PERFORM record_transition(j,'submitted');
    RETURN job_status(j.id);
END
$$;

CREATE OR REPLACE FUNCTION studio_experiments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(w) ORDER BY saved_at DESC),'[]'::jsonb))
    FROM (SELECT DISTINCT ON (r.experiment_id) r.experiment_id,r.revision,s.*,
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

CREATE FUNCTION prepare_list(rev uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    WITH history AS (
        SELECT j.*,t.plan_sha256,pr.summary,pr.processed_id
        FROM prepare_history h JOIN execution_job j ON h.job_id=j.id
        JOIN prepare_task t ON j.id=t.job_id LEFT JOIN prepare_result pr ON j.id=pr.job_id
        WHERE h.revision_id=rev
    ), recent AS (
        SELECT * FROM history ORDER BY created_at DESC LIMIT 24
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
        'job',job_status(j.id),'sample',j.request->'sample','parent',j.request->'preview',
        'recipe',p.recipe,'digest',p.sha256,'summary',j.summary,'processed_id',j.processed_id,
        'inherited',j.revision_id<>rev) ORDER BY j.created_at DESC),'[]'::jsonb))
    FROM history j JOIN feature_plan p ON j.plan_sha256=p.sha256
    WHERE j.id IN (SELECT id FROM recent) OR
        j.id=(SELECT id FROM history WHERE request->>'handler'='preview' ORDER BY created_at DESC LIMIT 1)
        OR j.id=(SELECT id FROM history WHERE processed_id IS NOT NULL ORDER BY created_at DESC LIMIT 1)
$$;
REVOKE ALL ON FUNCTION prepare_list FROM PUBLIC;

CREATE FUNCTION prepare_submit(rev uuid,k text,payload jsonb,plan_doc jsonb,refs jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e uuid; s studio_revision; j execution_job; prev execution_job; pin text; approved text;
BEGIN
    SELECT experiment_id INTO e FROM experiment_revision WHERE id=rev;
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    SELECT * INTO j FROM execution_job WHERE request_key=k;
    IF FOUND THEN
        IF j.revision_id<>rev OR (j.request-'expected')<>(payload-'expected') THEN
            RAISE EXCEPTION 'conflicting_submission' USING ERRCODE='23514';
        END IF;
        RETURN job_status(j.id);
    END IF;
    SELECT * INTO s FROM studio_revision WHERE id=rev;
    IF NOT FOUND OR rev<>(SELECT id FROM experiment_revision WHERE experiment_id=e ORDER BY revision DESC LIMIT 1)
        OR payload->>'format'<>'studio-prepare/1' OR payload->>'handler' NOT IN ('preview','build')
        OR NOT EXISTS (
            SELECT FROM execution_job x JOIN stream_batch b ON x.id=b.job_id
            JOIN source_offer o ON o.version_id=s.version_id
            WHERE x.id=(payload->>'batch')::uuid AND x.status='succeeded' AND b.receipt=payload->>'receipt'
            AND o.digest=payload->>'manifest_id' AND o.body->'development'->>'permission' IS NOT NULL
            AND (x.id=s.reuse_job OR x.revision_id=rev)
            AND NOT EXISTS (SELECT FROM jsonb_array_elements(refs) u WHERE NOT (
                u->>'stream'=ANY(s.streams) AND EXISTS(SELECT FROM stream_member m
                  WHERE m.job_id=x.id AND m.extraction_id=(u->>'extraction_id')::uuid AND m.kind=u->>'stream')))
        ) THEN RAISE EXCEPTION 'invalid_selection' USING ERRCODE='23514'; END IF;
    SELECT * INTO j FROM execution_job WHERE revision_id=rev AND status IN ('queued','running');
    IF FOUND THEN
        IF (j.request-'expected')=(payload-'expected') THEN RETURN job_status(j.id); END IF;
        RAISE EXCEPTION 'busy_revision' USING ERRCODE='23514';
    END IF;
    pin:=payload->>'plan_sha256';
    IF payload->>'handler'='build' THEN
        SELECT x.* INTO prev FROM execution_job x JOIN prepare_history h ON h.job_id=x.id
            WHERE h.revision_id=rev AND x.request->>'handler'='preview' ORDER BY x.created_at DESC LIMIT 1;
        IF NOT FOUND OR prev.status<>'succeeded' OR prev.id IS DISTINCT FROM (payload->>'preview')::uuid
           OR (prev.request-'handler'-'preview')<>(payload-'handler'-'preview') THEN
            RAISE EXCEPTION 'preview_required' USING ERRCODE='23514';
        END IF;
        SELECT signature INTO STRICT approved FROM prepare_result WHERE job_id=prev.id;
        payload:=jsonb_set(payload,'{expected}',to_jsonb(approved));
    END IF;
    INSERT INTO feature_plan VALUES(pin,plan_doc) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT FROM feature_plan p WHERE p.sha256=pin AND p.recipe=plan_doc) THEN
        RAISE EXCEPTION 'plan_changed' USING ERRCODE='23514';
    END IF;
    INSERT INTO execution_job(revision_id,stage,request_key,request,status,max_attempts,event_seq)
        VALUES(rev,'preprocessing',k,payload,'queued',2,1) RETURNING * INTO j;
    INSERT INTO prepare_task VALUES(j.id,pin,refs);
    INSERT INTO prepare_history VALUES(rev,j.id);
    PERFORM record_transition(j,'submitted');
    RETURN job_status(j.id);
END
$$;
REVOKE ALL ON FUNCTION prepare_submit FROM PUBLIC;

CREATE FUNCTION prepare_recipe(target uuid,ticket uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('plan',p.recipe,'inputs',t.inputs)
    FROM prepare_task t JOIN feature_plan p ON t.plan_sha256=p.sha256
    JOIN execution_job j ON j.id=t.job_id JOIN job_attempt a ON a.job_id=j.id
    WHERE j.id=target AND j.status='running' AND a.ordinal=j.attempts AND a.token=ticket
        AND a.ended_at IS NULL AND j.lease_until>clock_timestamp()
$$;
REVOKE ALL ON FUNCTION prepare_recipe FROM PUBLIC;

CREATE FUNCTION require_prepared() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM prepare_result WHERE job_id=NEW.id AND receipt=NEW.output_id) THEN
        RAISE EXCEPTION 'unverified_features' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER feature_publication BEFORE UPDATE OF status ON execution_job FOR EACH ROW
    WHEN (NEW.status='succeeded' AND NEW.request->>'format'='studio-prepare/1')
    EXECUTE FUNCTION require_prepared();

CREATE FUNCTION prepare_finish(target uuid,ticket uuid,pin text,nbytes integer,doc jsonb,sig text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; proof jsonb; vid uuid; sid uuid; pid uuid; ref text;
    pins jsonb:=doc->'pins'; product jsonb:=doc->'output';
BEGIN
    proof:=job_exchange(target,ticket,'inspect',pin,NULL);
    IF proof IS NULL THEN RETURN NULL; END IF;
    IF proof->>'status'='succeeded' THEN RETURN proof; END IF;
    SELECT * INTO STRICT j FROM execution_job WHERE id=target;
    IF j.request->>'format'<>'studio-prepare/1' OR j.request IS DISTINCT FROM doc->'request'
       OR proof->>'attempt_id' IS DISTINCT FROM doc->>'attempt_id'
       OR doc->>'job_id' IS DISTINCT FROM target::text THEN
        RAISE EXCEPTION 'invalid_receipt' USING ERRCODE='23514';
    END IF;
    INSERT INTO artifact(id,kind,sha256,size_bytes,origin) VALUES(pin,'report',pin,nbytes,'studio');
    INSERT INTO artifact_check(artifact_id,state) VALUES(pin,'verified');
    SELECT version_id INTO STRICT vid FROM studio_revision WHERE id=j.revision_id;
    INSERT INTO grouped_split(version_id,sha256) VALUES(vid,pins->>'split') ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT sid FROM grouped_split WHERE version_id=vid AND sha256=pins->>'split';
    IF j.request->>'handler'='build' THEN
        IF sig IS DISTINCT FROM j.request->>'expected' THEN
            RAISE EXCEPTION 'changed_preview' USING ERRCODE='23514';
        END IF;
        ref:='processed-'||(product->>'version');
        INSERT INTO artifact(id,kind,sha256,size_bytes,origin)
            VALUES(ref,'processed',product->>'sha256',(product->>'size')::bigint,'studio') ON CONFLICT DO NOTHING;
        IF NOT EXISTS(SELECT FROM artifact WHERE id=ref AND sha256=product->>'sha256'
            AND size_bytes=(product->>'size')::bigint) THEN
            RAISE EXCEPTION 'artifact_conflict' USING ERRCODE='23514';
        END IF;
        INSERT INTO artifact_check(artifact_id,state) VALUES(ref,'verified');
        INSERT INTO preprocessing(version_id,manifest_sha256,plan_sha256,split_id,code_revision,output_id,job_id)
            VALUES(vid,product->>'version',j.request->>'plan_sha256',sid,pins->>'code',ref,target)
            ON CONFLICT DO NOTHING RETURNING id INTO pid;
        IF pid IS NOT NULL THEN
            INSERT INTO preprocessing_input SELECT pid,(u->>'extraction_id')::uuid
              FROM prepare_task t CROSS JOIN LATERAL jsonb_array_elements(t.inputs) u
              WHERE t.job_id=target AND (pins->'eligible') @> jsonb_build_array(u->'ordinal');
        ELSE
            SELECT id INTO STRICT pid FROM preprocessing WHERE version_id=vid AND output_id=ref
                AND split_id=sid AND plan_sha256=j.request->>'plan_sha256' AND code_revision=pins->>'code';
        END IF;
    END IF;
    INSERT INTO prepare_result VALUES(target,pin,sig,doc-'request'-'attempt_id'-'job_id'-'format',pid);
    PERFORM end_attempt(j,'succeeded',pin);
    IF j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514'; END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION prepare_finish FROM PUBLIC;
