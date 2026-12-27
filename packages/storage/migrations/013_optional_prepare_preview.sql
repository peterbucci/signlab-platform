-- Keep existing job receipts, history and function grants. A linked build still
-- requires the matching successful preview and its exact signature at publication.
CREATE OR REPLACE FUNCTION prepare_submit(rev uuid,k text,payload jsonb,plan_doc jsonb,refs jsonb) RETURNS jsonb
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
    -- A direct build has neither a sample nor a preview. Only the catalog may set expected.
    IF payload->>'expected' IS NOT NULL
       OR (payload->>'handler'='preview' AND payload->>'preview' IS NOT NULL)
       OR ((payload->>'sample' IS NULL) IS DISTINCT FROM
           (payload->>'handler'='build' AND payload->>'preview' IS NULL)) THEN
        RAISE EXCEPTION 'invalid_selection' USING ERRCODE='23514';
    END IF;
    IF payload->>'preview' IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION prepare_finish(target uuid,ticket uuid,pin text,nbytes integer,doc jsonb,sig text)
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
        IF j.request->>'preview' IS NOT NULL AND sig IS DISTINCT FROM j.request->>'expected' THEN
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
