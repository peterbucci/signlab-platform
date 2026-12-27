-- Model options are immutable and independent of trained weights, runs and job attempts.
CREATE TABLE studio_model_version (
    revision_id uuid NOT NULL REFERENCES studio_revision,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    configuration_id uuid NOT NULL REFERENCES model_configuration,
    build_job uuid NOT NULL,
    inherited boolean NOT NULL DEFAULT false,
    PRIMARY KEY (revision_id,ordinal),
    FOREIGN KEY (revision_id,build_job) REFERENCES prepare_history(revision_id,job_id)
);
CREATE TRIGGER version_pinned BEFORE UPDATE OR DELETE ON studio_model_version
    FOR EACH ROW EXECUTE FUNCTION immutable_reference();

-- PostgreSQL runs this AFTER trigger after inherit_verified, in name order.
CREATE FUNCTION inherit_models() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.reuse_job IS NOT NULL THEN
        INSERT INTO studio_model_version
        SELECT NEW.id,row_number() OVER (ORDER BY m.ordinal),m.configuration_id,m.build_job,true
        FROM experiment_revision r
        LEFT JOIN experiment_revision prior ON prior.experiment_id=r.experiment_id AND prior.revision=r.revision-1
        JOIN studio_model_version m ON m.revision_id=coalesce(NEW.copied_from,prior.id)
        JOIN prepare_history h ON h.revision_id=NEW.id AND h.job_id=m.build_job
        WHERE r.id=NEW.id;
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER snapshot_models AFTER INSERT ON studio_revision
    FOR EACH ROW EXECUTE FUNCTION inherit_models();

-- The latest Prepare action must itself be a successful build. Never fall back to
-- an earlier success while a changed recipe is pending, failed or only previewed.
CREATE FUNCTION model_source(rev uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
    WITH latest AS (
        SELECT j.* FROM prepare_history h JOIN execution_job j ON j.id=h.job_id
        WHERE h.revision_id=rev ORDER BY j.created_at DESC LIMIT 1
    )
    SELECT jsonb_build_object(
        'job',j.id,'request',j.request,'receipt',pr.receipt,'processed_id',p.id,
        'recipe',f.recipe,'inputs',t.inputs,'summary',pr.summary,'signature',pr.signature,
        'stream_ids',ARRAY(SELECT i.extraction_id FROM preprocessing_input i WHERE i.preprocessing_id=p.id),
        'sha256',a.sha256,'size',a.size_bytes,'split',gs.sha256,'code',p.code_revision,
        'version',p.manifest_sha256,'plan',p.plan_sha256,'units',b.units
    )
    FROM latest j JOIN prepare_result pr ON pr.job_id=j.id
    JOIN prepare_task t ON t.job_id=j.id
    JOIN preprocessing p ON p.id=pr.processed_id
    JOIN grouped_split gs ON gs.id=p.split_id AND gs.version_id=p.version_id
    JOIN feature_plan f ON f.sha256=p.plan_sha256 AND t.plan_sha256=f.sha256
    JOIN studio_revision s ON s.id=rev AND s.version_id=p.version_id
    JOIN source_offer o ON o.version_id=s.version_id AND o.digest=j.request->>'manifest_id'
    JOIN stream_batch b ON b.receipt=j.request->>'receipt' AND b.job_id=(j.request->>'batch')::uuid
    JOIN artifact a ON a.id=p.output_id AND a.kind='processed'
    WHERE j.status='succeeded' AND j.stage='preprocessing' AND j.request->>'handler'='build'
      AND j.output_id=pr.receipt AND p.statistics_sha256 IS NULL
      AND p.output_id='processed-'||p.manifest_sha256 AND 'hands'=ANY(s.streams)
      AND (SELECT state FROM artifact_check WHERE artifact_id=a.id ORDER BY seq DESC LIMIT 1)='verified'
      AND NOT EXISTS (
         SELECT FROM preprocessing_input i JOIN extraction x ON x.id=i.extraction_id
         WHERE i.preprocessing_id=p.id AND (
             NOT EXISTS (SELECT FROM stream_member sm WHERE sm.job_id=b.job_id AND sm.extraction_id=x.id)
             OR (SELECT state FROM artifact_check WHERE artifact_id=x.artifact_id ORDER BY seq DESC LIMIT 1)
                IS DISTINCT FROM 'verified'))
$$;
REVOKE ALL ON FUNCTION model_source FROM PUBLIC;

CREATE FUNCTION studio_model(rev uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('source',model_source(rev),'history',coalesce((
        SELECT jsonb_agg(jsonb_build_object('id',c.id,'ordinal',m.ordinal,'sha256',c.sha256,
            'inherited',m.inherited,'job',m.build_job,'processed_id',pr.processed_id,
            'options',c.settings-'binding'-'format') ORDER BY m.ordinal DESC)
        FROM studio_model_version m JOIN model_configuration c ON c.id=m.configuration_id
        JOIN prepare_result pr ON pr.job_id=m.build_job WHERE m.revision_id=rev
    ),'[]'::jsonb))
    FROM studio_revision WHERE id=rev
$$;
REVOKE ALL ON FUNCTION studio_model FROM PUBLIC;

CREATE FUNCTION studio_model_save(rev uuid,build uuid,prior integer,pin text,doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner_id uuid; src jsonb; cid uuid; last_version studio_model_version; input_doc jsonb:=doc->'binding';
BEGIN
    SELECT experiment_id INTO STRICT owner_id FROM experiment_revision WHERE id=rev;
    PERFORM pg_advisory_xact_lock(110,hashtext(owner_id::text));
    src:=model_source(rev);
    IF src IS NULL OR rev<>(SELECT id FROM experiment_revision WHERE experiment_id=owner_id ORDER BY revision DESC LIMIT 1)
      OR src->>'job' IS DISTINCT FROM build::text OR doc->>'format' IS DISTINCT FROM 'studio-model/1'
      OR input_doc->>'processed_id' IS DISTINCT FROM src->>'processed_id'
      OR input_doc->>'dataset_version' IS DISTINCT FROM src->>'version'
      OR input_doc->>'output_sha256' IS DISTINCT FROM src->>'sha256'
      OR input_doc->>'split' IS DISTINCT FROM src->>'split'
      OR input_doc->>'order' IS DISTINCT FROM src#>>'{summary,pins,order}'
      OR input_doc->>'sources' IS DISTINCT FROM src#>>'{request,binding}'
      OR input_doc#>>'{features,plan_sha256}' IS DISTINCT FROM src->>'plan' THEN
        RAISE EXCEPTION 'stale_input' USING ERRCODE='23514';
    END IF;
    SELECT * INTO last_version FROM studio_model_version WHERE revision_id=rev ORDER BY ordinal DESC LIMIT 1;
    SELECT id INTO cid FROM model_configuration WHERE sha256=pin AND settings=doc;
    IF last_version.configuration_id=cid AND last_version.build_job=build THEN
        RETURN jsonb_build_object('id',cid,'ordinal',last_version.ordinal);
    END IF;
    IF coalesce(last_version.ordinal,0)<>prior THEN
        RAISE EXCEPTION 'stale_configuration' USING ERRCODE='23514';
    END IF;
    INSERT INTO model_configuration (sha256,settings) VALUES (pin,doc) ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT cid FROM model_configuration WHERE sha256=pin AND settings=doc;
    INSERT INTO studio_model_version(revision_id,ordinal,configuration_id,build_job)
        VALUES (rev,prior+1,cid,build);
    RETURN jsonb_build_object('id',cid,'ordinal',prior+1);
END
$$;
REVOKE ALL ON FUNCTION studio_model_save FROM PUBLIC;
