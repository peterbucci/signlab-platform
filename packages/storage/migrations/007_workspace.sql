-- #23 intake and the first #110 stages. Never infer dataset identity from feature rows.
CREATE TABLE source_offer (
    digest fingerprint PRIMARY KEY,
    body jsonb NOT NULL,
    version_id uuid UNIQUE REFERENCES dataset_version,
    offered_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE studio_revision (
    id uuid PRIMARY KEY REFERENCES experiment_revision,
    name text NOT NULL,
    version_id uuid REFERENCES source_offer(version_id),
    streams text[] NOT NULL,
    copied_from uuid REFERENCES studio_revision,
    reuse_job uuid REFERENCES execution_job,
    saved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER studio_pin BEFORE UPDATE OR DELETE ON studio_revision
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TABLE stream_batch (
    job_id uuid PRIMARY KEY REFERENCES execution_job,
    receipt fingerprint UNIQUE NOT NULL REFERENCES artifact,
    units jsonb NOT NULL
);
CREATE TRIGGER batch_pin BEFORE UPDATE OR DELETE ON stream_batch
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();
CREATE TABLE stream_member (
    job_id uuid REFERENCES stream_batch,
    extraction_id uuid REFERENCES extraction,
    kind text NOT NULL CHECK(kind IN ('hands','pose')),
    PRIMARY KEY(job_id,extraction_id)
);
CREATE TABLE clip_failure (
    job_id uuid PRIMARY KEY REFERENCES execution_job,
    ordinals integer[] NOT NULL
);

CREATE FUNCTION studio_register(pin text, offer jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE o source_offer; v uuid; ds uuid; item jsonb; n int:=0; session_key_id uuid; kind_name text;
BEGIN
    IF offer IS NOT NULL THEN
        INSERT INTO source_offer(digest,body) VALUES(pin,offer) ON CONFLICT DO NOTHING;
        RETURN jsonb_build_object('digest',pin);
    END IF;
    SELECT * INTO o FROM source_offer WHERE digest=pin FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF o.version_id IS NOT NULL THEN RETURN jsonb_build_object('id',o.version_id); END IF;
    PERFORM pg_advisory_xact_lock(23,hashtext(o.body->>'dataset'));
    SELECT d.id INTO ds FROM dataset d JOIN dataset_version dv ON d.id=dv.dataset_id
        JOIN source_offer so ON so.version_id=dv.id WHERE d.display_name=o.body->>'dataset'
        AND d.origin=o.body->>'origin' LIMIT 1;
    IF ds IS NULL THEN
        INSERT INTO dataset(display_name,origin) VALUES(o.body->>'dataset',o.body->>'origin') RETURNING id INTO ds;
    END IF;
    INSERT INTO dataset_version(dataset_id,manifest_sha256) VALUES(ds,pin) RETURNING id INTO v;
    kind_name:=CASE WHEN o.body->>'route'='raw' THEN 'landmarks' ELSE 'recording' END;
    FOR item IN SELECT value FROM jsonb_array_elements(o.body->'clips') LOOP
        INSERT INTO artifact(id,kind,sha256,size_bytes,origin,permission_id,permitted_uses)
            VALUES(item->>'id',kind_name,item->>'sha256',(item->>'size')::bigint,o.body->>'origin',
                   o.body->>'permission',ARRAY['extraction']) ON CONFLICT DO NOTHING;
        IF NOT EXISTS (SELECT FROM artifact WHERE id=item->>'id' AND kind=kind_name AND sha256=item->>'sha256'
                       AND size_bytes=(item->>'size')::bigint AND permission_id=o.body->>'permission') THEN
            RAISE EXCEPTION 'source_conflict' USING ERRCODE='23514';
        END IF;
        INSERT INTO artifact_check(artifact_id,state) VALUES(item->>'id','verified');
        INSERT INTO capture_session(signer_key,session_key) VALUES(item->>'signer',item->>'session') RETURNING id INTO session_key_id;
        IF kind_name='recording' THEN
            INSERT INTO recording(id,session_id) VALUES(item->>'id',session_key_id) ON CONFLICT DO NOTHING;
        END IF;
        INSERT INTO clip(version_id,ordinal,source_key,session_id,label,recording_id)
            VALUES(v,n,item->>'id',session_key_id,item->>'label',CASE WHEN kind_name='recording' THEN item->>'id' END);
        n:=n+1;
    END LOOP;
    UPDATE source_offer SET version_id=v WHERE digest=pin;
    RETURN jsonb_build_object('id',v);
END
$$;
REVOKE ALL ON FUNCTION studio_register FROM PUBLIC;

-- One row per raw version. Derived products and extraction batches have independent lists.
CREATE FUNCTION studio_sources() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
        'digest',o.digest,'id',o.version_id,'dataset_id',v.dataset_id,'info',o.body,
        'features',ARRAY(SELECT id FROM preprocessing WHERE version_id=o.version_id ORDER BY id),
        'batches',coalesce((SELECT jsonb_agg(jsonb_build_object('job',b.job_id,'receipt',b.receipt,
            'streams',s.streams,'units',b.units) ORDER BY j.created_at DESC)
            FROM stream_batch b JOIN execution_job j ON j.id=b.job_id JOIN studio_revision s ON s.id=j.revision_id
            WHERE s.version_id=o.version_id),'[]'::jsonb)
        ) ORDER BY o.offered_at DESC),'[]'::jsonb))
    FROM source_offer o LEFT JOIN dataset_version v ON o.version_id=v.id
$$;
REVOKE ALL ON FUNCTION studio_sources FROM PUBLIC;

-- Compare-and-swap on the current revision. A new copy can reference but never mutate its source.
CREATE FUNCTION studio_save(e uuid, previous uuid, title text, v uuid, kinds text[], reuse uuid, parent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r experiment_revision; result uuid; o source_offer;
BEGIN
    IF v IS NOT NULL THEN SELECT * INTO o FROM source_offer WHERE version_id=v; END IF;
    IF (v IS NOT NULL AND o.digest IS NULL) OR (v IS NULL AND cardinality(kinds)>0)
       OR kinds NOT IN (ARRAY[]::text[],ARRAY['hands'],ARRAY['pose'],ARRAY['hands','pose'])
       OR (o.body->>'route'='raw' AND 'pose'=ANY(kinds)) OR (parent IS NOT NULL AND
       (previous IS NOT NULL OR NOT EXISTS (SELECT FROM studio_revision WHERE id=parent))) THEN
       RAISE EXCEPTION 'incompatible_input' USING ERRCODE='23514';
    END IF;
    IF reuse IS NOT NULL AND (cardinality(kinds)=0 OR NOT EXISTS (
        SELECT FROM stream_batch b JOIN execution_job j ON j.id=b.job_id JOIN studio_revision s ON s.id=j.revision_id
        WHERE j.status='succeeded' AND s.version_id=v AND s.streams @> kinds AND b.job_id=reuse)) THEN
        RAISE EXCEPTION 'incompatible_stream' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    SELECT er.* INTO r FROM experiment_revision er JOIN studio_revision sr ON sr.id=er.id
        WHERE experiment_id=e ORDER BY revision DESC LIMIT 1;
    IF r.id IS DISTINCT FROM previous THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT FROM execution_job WHERE revision_id=previous AND status IN ('queued','running')) THEN
        RAISE EXCEPTION 'active_revision' USING ERRCODE='23514';
    END IF;
    IF previous IS NULL THEN
        INSERT INTO experiment(id,display_name) VALUES(e,title);
    ELSE
        UPDATE experiment SET display_name=title WHERE id=e;
    END IF;
    INSERT INTO experiment_revision(experiment_id,revision) VALUES(e,coalesce(r.revision,0)+1) RETURNING id INTO result;
    INSERT INTO studio_revision(id,name,version_id,streams,reuse_job,copied_from) VALUES(result,title,v,kinds,reuse,parent);
    RETURN jsonb_build_object('id',e,'revision_id',result);
END
$$;
REVOKE ALL ON FUNCTION studio_save FROM PUBLIC;

CREATE FUNCTION studio_experiments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(w) ORDER BY saved_at DESC),'[]'::jsonb))
    FROM (SELECT DISTINCT ON (r.experiment_id) r.experiment_id,r.revision,s.*,
        (SELECT jsonb_build_object('id',j.id,'status',j.status,'failed',f.ordinals)
            FROM execution_job j LEFT JOIN clip_failure f ON j.id=f.job_id
            WHERE j.revision_id=s.id ORDER BY j.created_at DESC LIMIT 1) AS job
        FROM studio_revision s JOIN experiment_revision r ON r.id=s.id
        ORDER BY r.experiment_id,r.revision DESC) w
$$;
REVOKE ALL ON FUNCTION studio_experiments FROM PUBLIC;

CREATE FUNCTION studio_submit(rev uuid, k text) RETURNS jsonb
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
    SELECT * INTO j FROM execution_job WHERE revision_id=rev AND status IN ('queued','running','succeeded');
    IF FOUND THEN RETURN job_status(j.id); END IF;
    body:=jsonb_build_object('format','studio-extract/1','handler',o.body->>'route','stage','extraction',
        'streams',s.streams,'manifest_id',o.digest,'total',jsonb_array_length(o.body->'clips'));
    INSERT INTO execution_job(revision_id,stage,request_key,request,status,max_attempts,event_seq)
        VALUES(rev,'extraction',k,body,'queued',2,1) RETURNING * INTO j;
    PERFORM record_transition(j,'submitted');
    RETURN job_status(j.id);
END
$$;
REVOKE ALL ON FUNCTION studio_submit FROM PUBLIC;

-- A synthetic receipt cannot complete an extraction. Require a complete verified batch.
CREATE FUNCTION require_streams() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM stream_batch WHERE job_id=NEW.id AND receipt=NEW.output_id) THEN
        RAISE EXCEPTION 'incomplete_streams' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER require_publication BEFORE UPDATE OF status ON execution_job FOR EACH ROW
    WHEN (NEW.status='succeeded' AND NEW.request->>'format'='studio-extract/1')
    EXECUTE FUNCTION require_streams();

CREATE FUNCTION studio_finish(target uuid, ticket uuid, pin text, size integer, doc jsonb, failed integer[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; proof jsonb; unit jsonb; cid uuid; stream_id text; xid uuid; published jsonb:='[]';
BEGIN
    proof:=job_exchange(target,ticket,'inspect',pin,NULL);
    IF proof IS NULL THEN RETURN NULL; END IF;
    IF proof->>'status'='succeeded' THEN RETURN proof; END IF;
    SELECT * INTO STRICT j FROM execution_job WHERE id=target;
    IF j.request->>'format'<>'studio-extract/1' THEN RAISE EXCEPTION 'wrong_handler' USING ERRCODE='23514'; END IF;
    IF failed IS NOT NULL THEN
        IF 0>ANY(failed) OR (j.request->>'total')::int<=ANY(failed) THEN
            RAISE EXCEPTION 'bad_ordinal' USING ERRCODE='23514';
        END IF;
        INSERT INTO clip_failure VALUES(target,failed);
        PERFORM end_attempt(j,'handler_error');
    ELSE
        IF doc->'request' IS DISTINCT FROM j.request OR doc->>'attempt_id' IS DISTINCT FROM proof->>'attempt_id'
           OR doc->>'job_id' IS DISTINCT FROM target::text OR
           jsonb_array_length(doc->'units')<>(j.request->>'total')::int*jsonb_array_length(j.request->'streams') THEN
            RAISE EXCEPTION 'invalid_receipt' USING ERRCODE='23514';
        END IF;
        INSERT INTO artifact(id,kind,sha256,size_bytes,origin) VALUES(pin,'report',pin,size,'studio');
        INSERT INTO artifact_check(artifact_id,state) VALUES(pin,'verified');
        FOR unit IN SELECT value FROM jsonb_array_elements(doc->'units') LOOP
            SELECT c.id INTO STRICT cid FROM clip c JOIN studio_revision s ON c.version_id=s.version_id
              WHERE s.id=j.revision_id AND c.ordinal=(unit->>'ordinal')::int AND c.source_key=unit->>'source'
                AND (unit->>'stream')=ANY(s.streams);
            stream_id:='processed-'||(unit->>'version');
            INSERT INTO artifact(id,kind,sha256,size_bytes,origin,extraction_version)
                VALUES(stream_id,'processed',unit->>'sha256',(unit->>'size')::bigint,'studio',unit->>'stream')
                ON CONFLICT DO NOTHING;
            IF NOT EXISTS (SELECT FROM artifact WHERE id=stream_id AND sha256=unit->>'sha256'
                           AND size_bytes=(unit->>'size')::bigint) THEN
                RAISE EXCEPTION 'changed_stream' USING ERRCODE='23514';
            END IF;
            INSERT INTO artifact_check(artifact_id,state) VALUES(stream_id,'verified');
            INSERT INTO extraction(clip_id,artifact_id,extractor_version,quality,job_id)
                VALUES(cid,stream_id,coalesce(unit->>'task','raw-f32/1'),
                   CASE WHEN (unit->>'detected')::int=0 THEN 'no_detection' ELSE 'observed' END,target)
                ON CONFLICT DO NOTHING;
            SELECT id INTO STRICT xid FROM extraction WHERE clip_id=cid AND artifact_id=stream_id;
            published:=published||jsonb_build_array(unit||jsonb_build_object('extraction_id',xid,'artifact_id',stream_id));
        END LOOP;
        INSERT INTO stream_batch VALUES(target,pin,published);
        INSERT INTO stream_member SELECT target,(u->>'extraction_id')::uuid,u->>'stream' FROM jsonb_array_elements(published) u;
        PERFORM end_attempt(j,'succeeded',pin);
    END IF;
    IF j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514'; END IF;
    RETURN job_status(target);
END
$$;
REVOKE ALL ON FUNCTION studio_finish FROM PUBLIC;

-- Extend the existing bounded monitor with handler identity and pinned clip counts.
CREATE OR REPLACE FUNCTION job_status(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('job_id',id,'stage',stage,'status',status,'run_id',run_id,
        'attempts',attempts,'max_attempts',max_attempts,'event_seq',event_seq,
        'handler',request->>'handler','output_id',output_id,'lease_until',lease_until)
    FROM execution_job WHERE id=target AND request IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION job_report(target uuid, ticket uuid, done integer, expected integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j execution_job; previous integer; cutoff bigint;
BEGIN
    SELECT * INTO j FROM execution_job WHERE id=target FOR UPDATE;
    IF NOT FOUND OR j.status<>'running' OR j.lease_until<=clock_timestamp()
       OR NOT EXISTS (SELECT FROM job_attempt WHERE job_id=target AND ordinal=j.attempts
                      AND token=ticket AND ended_at IS NULL) THEN
        RETURN NULL;
    END IF;
    SELECT max(completed) INTO previous FROM job_progress
        WHERE job_id=target AND ordinal=j.attempts;
    IF expected<>coalesce((j.request->>'total')::int,jsonb_array_length(j.request->'manifest'->'samples')-1)
       OR done<coalesce(previous,1) OR done>expected THEN
        RAISE EXCEPTION 'invalid_progress' USING ERRCODE='23514';
    END IF;
    IF done=previous THEN RETURN job_status(target); END IF;
    INSERT INTO job_progress(job_id,seq,ordinal,completed,total)
        VALUES (target,j.event_seq+1,j.attempts,done,expected);
    SELECT seq INTO cutoff FROM job_progress WHERE job_id=target
        ORDER BY seq DESC OFFSET 16 LIMIT 1;
    IF cutoff IS NOT NULL THEN
        DELETE FROM job_progress WHERE job_id=target AND seq<=cutoff;
    END IF;
    UPDATE execution_job SET event_seq=event_seq+1,
        trimmed_through=coalesce(cutoff,trimmed_through) WHERE id=target;
    IF j.lease_until<=clock_timestamp() THEN
        RAISE EXCEPTION 'lease_lost' USING ERRCODE='23514';
    END IF;
    RETURN job_status(target);
END
$$;
