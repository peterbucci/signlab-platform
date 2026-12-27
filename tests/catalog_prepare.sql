-- Check the persisted graph independently of the browser projection.
DO $$
DECLARE v uuid; rid uuid;
BEGIN
    SELECT version_id INTO STRICT v FROM source_offer WHERE body->'development'->>'permission' IS NOT NULL;
    SELECT id INTO STRICT rid FROM studio_revision WHERE version_id=v AND copied_from IS NOT NULL AND name='Desktop motion study copy';
    ASSERT (SELECT count(*) FROM preprocessing WHERE version_id=v)=2;
    ASSERT (SELECT count(DISTINCT split_id) FROM preprocessing WHERE version_id=v)=1;
    ASSERT (SELECT count(DISTINCT plan_sha256) FROM preprocessing WHERE version_id=v)=2;
    ASSERT (SELECT count(DISTINCT output_id) FROM preprocessing WHERE version_id=v)=2;
    ASSERT NOT EXISTS(SELECT FROM preprocessing WHERE version_id=v AND statistics_sha256 IS NOT NULL);
    ASSERT (SELECT count(*) FROM preprocessing p JOIN preprocessing_input i ON i.preprocessing_id=p.id WHERE p.version_id=v)=40;
    ASSERT (SELECT count(DISTINCT i.extraction_id) FROM preprocessing p JOIN preprocessing_input i ON i.preprocessing_id=p.id WHERE p.version_id=v)=20;
    ASSERT (SELECT count(*) FROM prepare_result WHERE processed_id IS NOT NULL)=3;
    ASSERT (SELECT count(*) FROM prepare_task t JOIN execution_job j ON j.id=t.job_id
        WHERE j.request->>'handler'='preview')=1;
    ASSERT EXISTS(SELECT FROM prepare_result r JOIN execution_job j ON j.id=r.job_id
        JOIN prepare_result p ON p.job_id=(j.request->>'preview')::uuid
        WHERE r.processed_id IS NOT NULL AND p.signature=j.request->>'expected' AND p.signature=r.signature);
    ASSERT EXISTS(SELECT FROM prepare_result r JOIN execution_job j ON j.id=r.job_id
        WHERE r.processed_id IS NOT NULL AND j.request->>'sample' IS NULL
        AND j.request->>'preview' IS NULL AND j.request->>'expected' IS NULL);
    ASSERT (SELECT count(DISTINCT processed_id) FROM prepare_result r JOIN prepare_history h USING(job_id) WHERE h.revision_id=rid)=2;
    ASSERT NOT EXISTS(SELECT FROM prepare_task t JOIN execution_job j ON t.job_id=j.id LEFT JOIN prepare_result r ON t.job_id=r.job_id
        WHERE (j.status='succeeded')<>(r.receipt IS NOT NULL) OR (r.receipt IS NOT NULL AND j.output_id<>r.receipt));
    ASSERT NOT EXISTS(SELECT FROM execution_job WHERE revision_id=rid);
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id WHERE s.version_id=v AND j.stage='extraction')=1;
    ASSERT NOT EXISTS(SELECT FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id WHERE s.version_id=v AND j.stage NOT IN ('extraction','preprocessing'));
    ASSERT (SELECT count(*) FROM prepare_task t JOIN execution_job j ON t.job_id=j.id WHERE j.status IN ('cancelled','failed'))=2;
    ASSERT NOT EXISTS (SELECT FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id WHERE s.version_id=v AND s.copied_from IS NOT NULL);
    ASSERT (SELECT count(*) FROM studio_model_version WHERE inherited)=2;
    ASSERT (SELECT count(DISTINCT c.settings->'architecture'->>'id')
        FROM studio_model_version m JOIN model_configuration c ON c.id=m.configuration_id)=7;
    ASSERT (SELECT count(DISTINCT configuration_id) FROM studio_model_version)=9;
    ASSERT (SELECT count(DISTINCT build_job) FROM studio_model_version)=1;
    ASSERT NOT EXISTS (SELECT FROM studio_model_version m JOIN model_configuration c ON c.id=m.configuration_id
        JOIN prepare_result r ON r.job_id=m.build_job WHERE
        c.settings#>>'{binding,processed_id}' IS DISTINCT FROM r.processed_id::text OR
        c.settings#>>'{binding,split}' IS DISTINCT FROM r.summary#>>'{pins,split}' OR
        c.settings#>>'{binding,order}' IS DISTINCT FROM r.summary#>>'{pins,order}');
    ASSERT NOT has_table_privilege('signlab_dispatch','studio_model_version','UPDATE');
    ASSERT NOT has_function_privilege('signlab_dispatch','model_source(uuid)','EXECUTE');
    RAISE NOTICE 'Two immutable prepared outputs. One extraction, one grouped split, twenty shared inputs, verified retry and duplicate lineage.';
END
$$;

-- Exercise a missing managed artifact in this isolated database without touching its files.
BEGIN;
DO $$
DECLARE fork uuid; artifact_key text;
BEGIN
    SELECT id INTO STRICT fork FROM studio_revision WHERE name='Model branch';
    SELECT p.output_id INTO STRICT artifact_key FROM preprocessing p
        WHERE p.id=(model_source(fork)->>'processed_id')::uuid;
    INSERT INTO artifact_check(artifact_id,state) VALUES(artifact_key,'missing');
    ASSERT model_source(fork) IS NULL;
    ASSERT jsonb_array_length(studio_model(fork)->'history')=9;
    BEGIN
        UPDATE studio_model_version SET ordinal=100 WHERE revision_id=fork AND ordinal=1;
        RAISE EXCEPTION 'version change succeeded';
    EXCEPTION WHEN check_violation THEN
        ASSERT SQLERRM='immutable_reference';
    END;
END
$$;
ROLLBACK;
