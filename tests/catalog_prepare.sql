-- Check the persisted graph independently of the browser projection.
DO $$
DECLARE v uuid; rid uuid;
BEGIN
    SELECT version_id INTO STRICT v FROM source_offer WHERE body->'development'->>'permission' IS NOT NULL;
    SELECT id INTO STRICT rid FROM studio_revision WHERE version_id=v AND copied_from IS NOT NULL;
    ASSERT (SELECT count(*) FROM preprocessing WHERE version_id=v)=2;
    ASSERT (SELECT count(DISTINCT split_id) FROM preprocessing WHERE version_id=v)=1;
    ASSERT (SELECT count(DISTINCT plan_sha256) FROM preprocessing WHERE version_id=v)=2;
    ASSERT (SELECT count(DISTINCT output_id) FROM preprocessing WHERE version_id=v)=2;
    ASSERT NOT EXISTS(SELECT FROM preprocessing WHERE version_id=v AND statistics_sha256 IS NOT NULL);
    ASSERT (SELECT count(*) FROM preprocessing p JOIN preprocessing_input i ON i.preprocessing_id=p.id WHERE p.version_id=v)=40;
    ASSERT (SELECT count(DISTINCT i.extraction_id) FROM preprocessing p JOIN preprocessing_input i ON i.preprocessing_id=p.id WHERE p.version_id=v)=20;
    ASSERT (SELECT count(*) FROM prepare_result WHERE processed_id IS NOT NULL)=3;
    ASSERT (SELECT count(DISTINCT processed_id) FROM prepare_result r JOIN prepare_history h USING(job_id) WHERE h.revision_id=rid)=2;
    ASSERT NOT EXISTS(SELECT FROM prepare_task t JOIN execution_job j ON t.job_id=j.id LEFT JOIN prepare_result r ON t.job_id=r.job_id
        WHERE (j.status='succeeded')<>(r.receipt IS NOT NULL) OR (r.receipt IS NOT NULL AND j.output_id<>r.receipt));
    ASSERT NOT EXISTS(SELECT FROM execution_job WHERE revision_id=rid);
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id WHERE s.version_id=v AND j.stage='extraction')=1;
    ASSERT NOT EXISTS(SELECT FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id WHERE s.version_id=v AND j.stage NOT IN ('extraction','preprocessing'));
    ASSERT (SELECT count(*) FROM prepare_task t JOIN execution_job j ON t.job_id=j.id WHERE j.status IN ('cancelled','failed'))=2;
    RAISE NOTICE 'Two immutable prepared outputs. One extraction, one grouped split, twenty shared inputs, verified retry and duplicate lineage.';
END
$$;
