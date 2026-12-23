-- Roll back synthetic downstream references. No Prepare handler or real outputs.
BEGIN;
DO $$
DECLARE v uuid; original jsonb; now_visible jsonb; plan text; output text; p uuid; i int;
BEGIN
    SELECT version_id INTO STRICT v FROM source_offer WHERE body->>'route'='raw';
    SELECT x INTO STRICT original FROM jsonb_array_elements(studio_sources()->'items') x WHERE (x->>'id')::uuid=v;
    ASSERT jsonb_array_length(original->'features')=0;
    ASSERT (SELECT count(*) FROM stream_batch)=2;
    ASSERT (SELECT count(*) FROM stream_member)=24;
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id)=3;
    ASSERT NOT EXISTS(SELECT FROM stream_batch b JOIN execution_job j ON j.id=b.job_id WHERE j.status<>'succeeded');
    FOR i IN 1..2 LOOP
        plan:=repeat(i::text,63)||'a';
        output:='processed-'||plan;
        INSERT INTO feature_plan VALUES(plan,jsonb_build_object('test',i));
        INSERT INTO artifact(id,kind,sha256,size_bytes) VALUES(output,'processed',plan,0);
        INSERT INTO preprocessing(version_id,manifest_sha256,plan_sha256,code_revision,output_id)
            VALUES(v,plan,plan,'catalog-test',output) RETURNING id INTO p;
        INSERT INTO preprocessing_input SELECT p,e.id FROM extraction e JOIN clip c ON c.id=e.clip_id WHERE c.version_id=v;
    END LOOP;
    SELECT x INTO STRICT now_visible FROM jsonb_array_elements(studio_sources()->'items') x WHERE (x->>'id')::uuid=v;
    ASSERT original-'features'=now_visible-'features';
    ASSERT jsonb_array_length(now_visible->'features')=2;
    ASSERT (SELECT count(DISTINCT extraction_id) FROM preprocessing_input pi JOIN preprocessing pr ON pr.id=pi.preprocessing_id WHERE version_id=v)=8;
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id)=3;
    RAISE NOTICE 'One raw version before and after two feature references. Same eight extraction IDs, same permissions, no new jobs.';
END
$$;
ROLLBACK;
