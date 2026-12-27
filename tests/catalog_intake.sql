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
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id)=4;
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
    ASSERT (SELECT count(*) FROM execution_job j JOIN studio_revision s ON s.id=j.revision_id)=4;
    RAISE NOTICE 'One raw version before and after two feature references. Same eight extraction IDs, same permissions, no new jobs.';
END
$$;
-- Exercise editable state, name CAS, immutable history, and freeze/retry identity.
DO $$
DECLARE e uuid:=gen_random_uuid(); a uuid; b uuid; c uuid; raw_v uuid; video_v uuid;
        work uuid; previous_record jsonb; frozen jsonb; cnt bigint; key text:='draft-test-'||gen_random_uuid();
BEGIN
    SELECT version_id INTO STRICT raw_v FROM source_offer WHERE body->>'route'='raw';
    SELECT version_id INTO STRICT video_v FROM source_offer WHERE body->>'route'='video';
    SELECT count(*) INTO cnt FROM experiment_revision;
    SELECT to_jsonb(s) INTO previous_record FROM studio_revision s LIMIT 1;
    a:=(studio_save(e,NULL,'Draft test',NULL,ARRAY[]::text[],NULL,NULL)->>'revision_id')::uuid;
    ASSERT (SELECT count(*) FROM experiment_revision)=cnt;
    ASSERT (SELECT (x->>'draft')::boolean FROM jsonb_array_elements(studio_experiments()->'items') x WHERE x->>'id'=a::text);
    b:=(studio_save(e,a,'Draft test',raw_v,ARRAY['hands'],NULL,NULL)->>'revision_id')::uuid;
    ASSERT b<>a;
    BEGIN
        PERFORM studio_save(e,a,'Stale',video_v,ARRAY['hands'],NULL,NULL);
        RAISE EXCEPTION 'stale save accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    c:=(studio_save(e,b,'Draft test',video_v,ARRAY['hands','pose'],NULL,NULL)->>'revision_id')::uuid;
    ASSERT c<>b AND (SELECT count(*) FROM experiment_revision)=cnt;
    ASSERT (studio_save(e,c,'Draft test',video_v,ARRAY['hands','pose'],NULL,NULL)->>'revision_id')::uuid=c;
    PERFORM studio_rename(e,'Renamed draft','Draft test');
    ASSERT (SELECT display_name FROM experiment WHERE id=e)='Renamed draft';
    ASSERT (SELECT count(*) FROM experiment_revision)=cnt;
    work:=(studio_submit(c,key)->>'job_id')::uuid;
    ASSERT (studio_submit(c,key)->>'job_id')::uuid=work;
    ASSERT (SELECT revision FROM experiment_revision WHERE id=c)=1;
    ASSERT NOT EXISTS(SELECT FROM studio_draft WHERE experiment_id=e);
    SELECT to_jsonb(s) INTO frozen FROM studio_revision s WHERE id=c;
    PERFORM studio_rename(e,'Renamed frozen','Renamed draft');
    ASSERT (SELECT to_jsonb(s) FROM studio_revision s WHERE id=c)=frozen;
    BEGIN
        PERFORM studio_save(e,c,'Renamed frozen',raw_v,ARRAY['hands'],NULL,NULL);
        RAISE EXCEPTION 'active revision editable';
    EXCEPTION WHEN check_violation THEN NULL; END;
    PERFORM job_cancel(work);
    a:=(studio_save(e,c,'Renamed frozen',raw_v,ARRAY['hands'],NULL,NULL)->>'revision_id')::uuid;
    ASSERT (SELECT count(*) FROM experiment_revision)=cnt+1;
    ASSERT (SELECT to_jsonb(s) FROM studio_revision s WHERE id=c)=frozen;
    ASSERT EXISTS(SELECT FROM jsonb_array_elements(studio_revisions()->'items') x WHERE x->>'id'=c::text);
    BEGIN
        PERFORM studio_submit(c,key||'-stale');
        RAISE EXCEPTION 'obsolete revision submitted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    PERFORM studio_submit(a,key||'-second');
    ASSERT (SELECT revision FROM experiment_revision WHERE id=a)=2;
    ASSERT (SELECT to_jsonb(s) FROM studio_revision s WHERE id=c)=frozen;
    ASSERT (SELECT to_jsonb(s) FROM studio_revision s WHERE s.id=(previous_record->>'id')::uuid)=previous_record;
    RAISE NOTICE 'Draft saves, metadata rename, revision freeze, stale/active guards and preservation passed.';
END
$$;
ROLLBACK;
