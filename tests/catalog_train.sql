-- The previous Prepare rehearsal used 1 extraction and 7 Prepare jobs. Returning
-- from v1 to A adds one explicit preview and one cache lookup, no extraction.
DO $$
DECLARE v uuid; branch uuid;
BEGIN
    SELECT version_id,id INTO STRICT v,branch FROM studio_revision WHERE name='Model branch';
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON j.revision_id=s.id
        WHERE s.version_id=v AND j.stage='extraction')=1;
    ASSERT (SELECT count(*) FROM prepare_task)=9;
    ASSERT NOT EXISTS(SELECT FROM execution_job WHERE revision_id=branch AND stage<>'training');
    ASSERT (SELECT count(*) FROM preprocessing WHERE version_id=v)=2;
    ASSERT (SELECT count(*) FROM fit_result)=6;
    ASSERT (SELECT count(*) FROM fit_schedule)=6;
    ASSERT (SELECT count(DISTINCT run_id) FROM execution_job WHERE request->>'handler'='fit')=8;
    ASSERT (SELECT count(DISTINCT request->>'processed_id') FROM execution_job WHERE request->>'handler'='fit')=1;
    ASSERT (SELECT count(DISTINCT manifest->>'split') FROM fit_result)=1;
    ASSERT (SELECT count(DISTINCT manifest->>'order') FROM fit_result)=1;
    ASSERT (SELECT count(*) FROM fit_result f JOIN execution_job j ON f.job_id=j.id
        JOIN registered_model m ON f.model_id=m.id JOIN checkpoint c ON c.id=m.checkpoint_id
        JOIN attempt a ON a.id=c.attempt_id JOIN training_run r ON a.run_id=r.id
        JOIN artifact w ON c.artifact_id=w.id JOIN artifact b ON b.id=m.bundle_id
        WHERE a.job_id=j.id AND a.ordinal=j.attempts AND r.status='succeeded'
        AND c.artifact_id=f.manifest->>'checkpoint' AND b.id=j.output_id
        AND w.kind='checkpoint' AND b.kind='model' AND NOT m.approved_private
        AND m.compatibility_sha256=j.request->>'configuration_sha256'
        AND r.metrics->>'epoch'=f.manifest#>>'{epochs,-1,best}')=6;
    ASSERT NOT EXISTS(SELECT FROM attempt a JOIN checkpoint c ON c.attempt_id=a.id
        JOIN job_attempt ja ON a.id=ja.id WHERE ja.outcome<>'succeeded');
    ASSERT NOT has_table_privilege('signlab_dispatch','fit_epoch','UPDATE');
    ASSERT NOT has_table_privilege('signlab_dispatch','registered_model','INSERT');
    RAISE NOTICE 'Training verified: 1 extraction, 9 Prepare submissions including 2 for plan return, 8 runs, 6 registered checkpoints. One cancelled and one failed. No extra jobs on the fork.';
END
$$;
