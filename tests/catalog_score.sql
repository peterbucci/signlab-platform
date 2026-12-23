DO $$
DECLARE v uuid;
BEGIN
    SELECT version_id INTO STRICT v FROM studio_revision WHERE name='Independent duplicate';
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON j.revision_id=s.id
        WHERE s.version_id=v AND j.stage='extraction')=1;
    ASSERT (SELECT count(*) FROM prepare_task)=9;
    ASSERT (SELECT count(*) FROM fit_result)=7;
    ASSERT (SELECT count(*) FROM score_selection)=4;
    ASSERT (SELECT count(*) FROM score_result)=2;
    -- The catalog rehearsal already registered its own validation and independent identities.
    ASSERT (SELECT count(*) FROM evaluation e JOIN score_result f ON f.evaluation_id=e.id
        WHERE e.scope='independent')=2;
    ASSERT (SELECT count(DISTINCT scope) FROM evaluation
        WHERE protocol_sha256=repeat('f',64) AND metrics='{}'::jsonb)=2;
    ASSERT (SELECT count(DISTINCT run_id) FROM execution_job WHERE request->>'handler'='fit')=9;
    ASSERT NOT EXISTS(SELECT FROM score_selection s JOIN execution_job j ON j.id=s.job_id
        WHERE j.status IN ('failed','cancelled') AND j.output_id IS NOT NULL);
    ASSERT (SELECT count(DISTINCT protocol) FROM score_selection)=1;
    ASSERT (SELECT count(DISTINCT version_id) FROM score_selection)=1;
    ASSERT (SELECT count(DISTINCT model_id) FROM score_selection)=2;
    ASSERT (SELECT count(*) FROM job_attempt a JOIN score_selection s ON s.job_id=a.job_id)=5;
    ASSERT (SELECT count(*) FROM score_result f JOIN evaluation e ON f.evaluation_id=e.id
        JOIN score_selection s ON s.job_id=f.job_id JOIN execution_job j ON j.id=f.job_id AND j.id=e.job_id
        JOIN artifact_summary p ON j.output_id=p.id JOIN job_attempt a ON j.id=a.job_id
        WHERE j.status='succeeded' AND a.outcome='succeeded' AND f.manifest->>'attempt_id'=a.id::text
        AND j.output_id=f.artifact_id AND p.state='verified' AND e.version_id=s.version_id
        AND e.protocol_sha256=s.protocol AND e.metrics=f.manifest->'metrics' AND e.model_id=s.model_id)=2;
    ASSERT NOT has_table_privilege('signlab_dispatch','score_result','INSERT');
    ASSERT NOT has_table_privilege('signlab_dispatch','evaluation','UPDATE');
    RAISE NOTICE 'Independent reports verified. 1 extraction, 9 Prepare jobs, 9 training runs, 7 checkpoints, 4 evaluation jobs, 5 attempts, 2 reports.';
END
$$;
