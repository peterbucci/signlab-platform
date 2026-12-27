-- New editable configurations are separate from immutable published revisions.
-- No existing experiment, revision, job, artifact, or result is rewritten.
CREATE TABLE studio_draft (
    experiment_id uuid PRIMARY KEY REFERENCES experiment,
    id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
    version_id uuid REFERENCES source_offer(version_id),
    streams text[] NOT NULL,
    copied_from uuid REFERENCES studio_revision,
    saved_at timestamptz NOT NULL DEFAULT now()
);

-- Called only with the experiment advisory lock held. The draft token becomes
-- the frozen revision ID, preserving submission and retry identity.
CREATE FUNCTION freeze_studio_draft(e uuid, token uuid, reuse uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d studio_draft; title text; n integer;
BEGIN
    SELECT * INTO STRICT d FROM studio_draft WHERE experiment_id=e AND id=token;
    SELECT display_name INTO STRICT title FROM experiment WHERE id=e;
    SELECT coalesce(max(revision),0)+1 INTO n FROM experiment_revision WHERE experiment_id=e;
    DELETE FROM studio_draft WHERE experiment_id=e;
    INSERT INTO experiment_revision(id,experiment_id,revision) VALUES(token,e,n);
    INSERT INTO studio_revision(id,name,version_id,streams,copied_from,reuse_job)
        VALUES(token,title,d.version_id,d.streams,d.copied_from,reuse);
    RETURN token;
END
$$;
REVOKE ALL ON FUNCTION freeze_studio_draft FROM PUBLIC;

CREATE OR REPLACE FUNCTION studio_save(e uuid, previous uuid, title text, v uuid, kinds text[], reuse uuid, parent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r experiment_revision; s studio_revision; d studio_draft; result uuid; o source_offer;
BEGIN
    IF v IS NOT NULL THEN SELECT * INTO o FROM source_offer WHERE version_id=v; END IF;
    IF (v IS NOT NULL AND o.digest IS NULL) OR (v IS NULL AND cardinality(kinds)>0)
       OR kinds IS NULL OR kinds NOT IN (ARRAY[]::text[],ARRAY['hands'],ARRAY['pose'],ARRAY['hands','pose'])
       OR (o.body->>'route'='raw' AND 'pose'=ANY(kinds)) OR (parent IS NOT NULL AND
       (previous IS NOT NULL OR NOT EXISTS (SELECT FROM studio_revision WHERE id=parent))) THEN
       RAISE EXCEPTION 'incompatible_input' USING ERRCODE='23514';
    END IF;
    IF reuse IS NOT NULL AND (cardinality(kinds)=0 OR NOT EXISTS (
        SELECT FROM stream_batch b JOIN execution_job j ON j.id=b.job_id JOIN studio_revision sr ON sr.id=j.revision_id
        WHERE j.status='succeeded' AND sr.version_id=v AND sr.streams @> kinds AND b.job_id=reuse)) THEN
        RAISE EXCEPTION 'incompatible_stream' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    SELECT er.* INTO r FROM experiment_revision er JOIN studio_revision sr ON sr.id=er.id
        WHERE experiment_id=e ORDER BY revision DESC LIMIT 1;
    SELECT * INTO d FROM studio_draft WHERE experiment_id=e;
    IF coalesce(d.id,r.id) IS DISTINCT FROM previous THEN
        RAISE EXCEPTION 'stale_revision' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT FROM execution_job WHERE revision_id=r.id AND status IN ('queued','running')) THEN
        RAISE EXCEPTION 'active_revision' USING ERRCODE='23514';
    END IF;
    IF previous IS NULL THEN
        INSERT INTO experiment(id,display_name) VALUES(e,title);
    END IF;
    -- Never overwrite the current name from a stale configuration editor.
    IF d.id IS NOT NULL AND d.version_id IS NOT DISTINCT FROM v AND d.streams=kinds THEN
        result:=d.id;
    ELSIF d.id IS NOT NULL THEN
        UPDATE studio_draft SET id=gen_random_uuid(),version_id=v,streams=kinds,saved_at=now()
            WHERE experiment_id=e RETURNING id INTO result;
    ELSE
        SELECT * INTO s FROM studio_revision WHERE id=r.id;
        IF s.id IS NOT NULL AND s.version_id IS NOT DISTINCT FROM v AND s.streams=kinds
            AND (reuse IS NULL OR reuse=s.reuse_job OR EXISTS (
                SELECT FROM execution_job WHERE id=reuse AND revision_id=s.id AND stage='extraction'
                    AND status='succeeded')) THEN
            RETURN jsonb_build_object('id',e,'revision_id',s.id);
        END IF;
        INSERT INTO studio_draft(experiment_id,version_id,streams,copied_from)
            VALUES(e,v,kinds,parent) RETURNING id INTO result;
    END IF;
    -- Explicitly binding verified work is also a commitment to pinned inputs.
    IF reuse IS NOT NULL THEN PERFORM freeze_studio_draft(e,result,reuse); END IF;
    RETURN jsonb_build_object('id',e,'revision_id',result);
END
$$;

CREATE FUNCTION studio_rename(e uuid, title text, previous_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    UPDATE experiment SET display_name=title WHERE id=e AND display_name=previous_name
        AND (EXISTS (SELECT FROM studio_draft WHERE experiment_id=e)
          OR EXISTS (SELECT FROM experiment_revision r JOIN studio_revision s ON r.id=s.id WHERE r.experiment_id=e));
    IF NOT FOUND THEN RAISE EXCEPTION 'stale_name' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('id',e);
END
$$;
REVOKE ALL ON FUNCTION studio_rename FROM PUBLIC;

-- A client holding an old frozen screen must not start additional work on it
-- while a new draft is current. Existing jobs and their history are untouched.
CREATE FUNCTION studio_guard_draft() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e uuid;
BEGIN
    SELECT experiment_id INTO e FROM experiment_revision WHERE id=NEW.revision_id;
    IF EXISTS(SELECT FROM studio_draft WHERE experiment_id=e) THEN
        RAISE EXCEPTION 'stale_stage' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION studio_guard_draft FROM PUBLIC;
CREATE TRIGGER draft_job_guard BEFORE INSERT ON execution_job
    FOR EACH ROW EXECUTE FUNCTION studio_guard_draft();
CREATE TRIGGER draft_model_guard BEFORE INSERT ON studio_model_version
    FOR EACH ROW EXECUTE FUNCTION studio_guard_draft();

-- The complete frozen catalog is separately accessible, including older results.
CREATE VIEW studio_frozen AS
SELECT r.experiment_id,r.revision,s.*, false AS draft,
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
        FROM studio_revision s JOIN experiment_revision r ON r.id=s.id;

CREATE FUNCTION studio_revisions() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(s) ORDER BY saved_at DESC),'[]'::jsonb))
        FROM studio_frozen s
$$;
REVOKE ALL ON FUNCTION studio_revisions FROM PUBLIC;

CREATE OR REPLACE FUNCTION studio_experiments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    WITH frozen AS (
        SELECT DISTINCT ON (s.experiment_id) s.* FROM studio_frozen s
        WHERE NOT EXISTS (SELECT FROM studio_draft d WHERE d.experiment_id=s.experiment_id)
        ORDER BY s.experiment_id,s.revision DESC
    ), current_rows AS (
        SELECT to_jsonb(s)||jsonb_build_object('name',e.display_name) AS item,s.saved_at
            FROM frozen s JOIN experiment e ON e.id=s.experiment_id
        UNION ALL
        SELECT jsonb_build_object('experiment_id',d.experiment_id,'id',d.id,'draft',true,
            'name',e.display_name,'revision',coalesce((SELECT max(revision) FROM experiment_revision
                WHERE experiment_id=d.experiment_id),0),'version_id',d.version_id,'streams',d.streams,
            'copied_from',d.copied_from,'reuse_job',NULL,'job',NULL),d.saved_at
            FROM studio_draft d JOIN experiment e ON e.id=d.experiment_id
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY saved_at DESC),'[]'::jsonb))
        FROM current_rows
$$;

CREATE OR REPLACE FUNCTION studio_submit(rev uuid, k text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s studio_revision; o source_offer; j execution_job; body jsonb; e uuid; d studio_draft;
BEGIN
    SELECT experiment_id INTO e FROM experiment_revision WHERE id=rev;
    IF e IS NULL THEN SELECT experiment_id INTO e FROM studio_draft WHERE id=rev; END IF;
    IF e IS NULL THEN RAISE EXCEPTION 'stale_stage' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(110,hashtext(e::text));
    SELECT * INTO j FROM execution_job WHERE request_key=k;
    IF FOUND THEN
        IF j.revision_id<>rev THEN RAISE EXCEPTION 'wrong_key' USING ERRCODE='23514'; END IF;
        RETURN job_status(j.id);
    END IF;
    SELECT * INTO d FROM studio_draft WHERE experiment_id=e;
    IF FOUND THEN
        IF d.id<>rev OR d.version_id IS NULL OR cardinality(d.streams)=0 THEN
            RAISE EXCEPTION 'stale_stage' USING ERRCODE='23514';
        END IF;
        PERFORM freeze_studio_draft(e,rev,NULL);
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

