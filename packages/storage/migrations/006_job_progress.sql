-- Retain the immutable #20 lifecycle independently of the rolling progress window.
CREATE TABLE job_progress (
    job_id uuid NOT NULL,
    seq bigint NOT NULL,
    ordinal integer NOT NULL,
    completed integer NOT NULL CHECK (completed BETWEEN 1 AND total),
    total integer NOT NULL CHECK (total BETWEEN 1 AND 63),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (job_id,seq),
    UNIQUE (job_id,ordinal,completed),
    FOREIGN KEY (job_id,ordinal) REFERENCES job_attempt(job_id,ordinal)
);
ALTER TABLE execution_job ADD COLUMN trimmed_through bigint NOT NULL DEFAULT 0;
CREATE INDEX job_recency ON execution_job(created_at DESC,id DESC) WHERE request IS NOT NULL;

-- Worker progress never changes status, renews a lease or publishes a result.
CREATE FUNCTION job_report(target uuid, ticket uuid, done integer, expected integer)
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
    IF expected<>jsonb_array_length(j.request->'manifest'->'samples')-1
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
REVOKE ALL ON FUNCTION job_report FROM PUBLIC;

-- Lifecycle (at most 7 rows) and progress (16) share a per-job cursor and one MVCC snapshot.
CREATE FUNCTION job_feed(target uuid, cursor_seq bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    WITH head AS (
        SELECT j.*,v.experiment_id,r.seed,
               (cursor_seq IS NULL OR cursor_seq<j.trimmed_through OR cursor_seq>j.event_seq) AS reset
        FROM execution_job j JOIN experiment_revision v ON v.id=j.revision_id
        LEFT JOIN training_run r ON r.id=j.run_id
        WHERE j.id=target AND j.request IS NOT NULL
    ), retained AS (
        SELECT seq,ordinal,kind,occurred_at,status,NULL::integer completed,NULL::integer total
            FROM job_event WHERE job_id=target
        UNION ALL
        SELECT seq,ordinal,'progress',occurred_at,'running',completed,total
            FROM job_progress WHERE job_id=target
    )
    SELECT jsonb_build_object(
        'format','signlab-events/1', 'reset',h.reset, 'trimmed_through',h.trimmed_through,
        'job',job_status(target) || jsonb_build_object(
            'created_at',h.created_at,'revision_id',h.revision_id,'experiment_id',h.experiment_id,
            'seed',h.seed,'lease_expired',coalesce(h.lease_until<=statement_timestamp(),false)),
        'events',coalesce((
            SELECT jsonb_agg(to_jsonb(e) || jsonb_build_object('attempt_id',a.id) ORDER BY e.seq)
            FROM retained e LEFT JOIN job_attempt a ON a.job_id=target AND a.ordinal=e.ordinal
            WHERE h.reset OR e.seq>cursor_seq
        ),'[]'::jsonb)
    ) FROM head h
$$;
REVOKE ALL ON FUNCTION job_feed FROM PUBLIC;

CREATE FUNCTION job_recent() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(
        job_status(id) || jsonb_build_object('created_at',created_at)
        ORDER BY created_at DESC,id DESC
    ),'[]'::jsonb))
    FROM (SELECT id,created_at FROM execution_job WHERE request IS NOT NULL
          ORDER BY created_at DESC,id DESC LIMIT 12) recent
$$;
REVOKE ALL ON FUNCTION job_recent FROM PUBLIC;
