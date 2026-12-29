DROP FUNCTION IF EXISTS pulsar.get_single_queue_metrics(TEXT) CASCADE;

CREATE OR REPLACE FUNCTION pulsar.get_single_queue_metrics(target_queue TEXT)
RETURNS TABLE (
    queue_name TEXT,
    ready_jobs BIGINT,
    delayed_jobs BIGINT,
    total_jobs BIGINT,
    next_visible_at TIMESTAMPTZ
)
LANGUAGE plpgsql AS $$
BEGIN
    RETURN QUERY EXECUTE format(
        'SELECT
            %L::TEXT,
            COUNT(*) FILTER (WHERE vt <= clock_timestamp()),
            COUNT(*) FILTER (WHERE vt > clock_timestamp() AND read_ct = 0),
            COUNT(*),
            MIN(vt) FILTER (WHERE vt > clock_timestamp() AND read_ct = 0)
        FROM pgmq.%I',
        target_queue,
        'q_' || target_queue
    );
END;
$$;