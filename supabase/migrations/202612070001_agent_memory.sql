BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

CREATE TABLE public.agent_memories (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    batch_id uuid NOT NULL,
    item_index integer NOT NULL CHECK (item_index >= 0),
    trip_id uuid,
    kind text NOT NULL CHECK (kind IN ('trip', 'conversation')),
    summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 1200),
    facts jsonb NOT NULL DEFAULT '{}',
    embedding vector(1024) NOT NULL,
    embedding_model text NOT NULL,
    embedding_digest text NOT NULL,
    source_from timestamptz NOT NULL,
    source_to timestamptz NOT NULL CHECK (source_to >= source_from),
    created_at timestamptz NOT NULL DEFAULT now(),
    search_text tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', summary || ' ' || facts::text)
    ) STORED,
    PRIMARY KEY (user_id, batch_id, item_index)
);
CREATE INDEX agent_memories_owner_date ON public.agent_memories(user_id, source_to DESC);
CREATE INDEX agent_memories_owner_alias ON public.agent_memories(user_id, lower(facts->>'alias'));
CREATE INDEX agent_memories_text ON public.agent_memories USING gin(search_text);

ALTER TABLE public.agent_memories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_memories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.agent_memories TO authenticated;
DO $role$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bolchaal_memory_writer') THEN
        CREATE ROLE bolchaal_memory_writer NOLOGIN;
    END IF;
END
$role$;
GRANT bolchaal_memory_writer TO authenticator;
GRANT USAGE ON SCHEMA public TO bolchaal_memory_writer;
GRANT USAGE ON SCHEMA extensions TO authenticated, bolchaal_memory_writer;
GRANT INSERT ON public.agent_memories TO bolchaal_memory_writer;
GRANT SELECT (user_id, batch_id, item_index) ON public.agent_memories TO bolchaal_memory_writer;
CREATE POLICY memory_worker_insert ON public.agent_memories FOR INSERT TO bolchaal_memory_writer
    WITH CHECK (true);
CREATE POLICY memory_worker_conflict_keys ON public.agent_memories FOR SELECT TO bolchaal_memory_writer
    USING (true);
CREATE POLICY memory_owner_read ON public.agent_memories FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- Exact cosine search within the signed-in owner's records. This preserves
-- recall for small per-user collections even when other users have many rows.
CREATE FUNCTION public.search_agent_memories(
    query_text text, query_embedding jsonb, query_digest text, query_model text,
    after_time timestamptz DEFAULT NULL, before_time timestamptz DEFAULT NULL
) RETURNS TABLE (batch_id uuid, summary text, facts jsonb, source_from timestamptz, source_to timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, extensions
AS $$
    WITH latest AS (
        SELECT m.*,
            row_number() OVER (
                PARTITION BY lower(m.facts->>'alias')
                ORDER BY m.source_to DESC, m.created_at DESC, m.batch_id, m.item_index
            ) AS alias_rank
        FROM public.agent_memories m
        WHERE m.user_id = (SELECT auth.uid())
          AND (after_time IS NULL OR m.source_to >= after_time)
          AND (before_time IS NULL OR m.source_from < before_time)
    ), scored AS (
        SELECT m.*,
            ts_rank(m.search_text, plainto_tsquery('simple', query_text)) AS text_rank,
            CASE WHEN query_embedding IS NOT NULL AND m.embedding_model = query_model
                AND m.embedding_digest = query_digest
                THEN 1 - (m.embedding <=> (query_embedding::text)::vector(1024))
            END AS similarity,
            CASE WHEN lower(query_text) IN (
                lower(m.facts->>'alias'), lower(m.facts#>>'{destination,name}'), m.facts#>>'{destination,id}'
            ) THEN 1 ELSE 0 END AS exact
        FROM latest m
        WHERE m.facts->>'alias' IS NULL OR m.alias_rank = 1
    )
    SELECT m.batch_id, m.summary, m.facts, m.source_from, m.source_to
    FROM scored m
    WHERE m.exact = 1 OR m.text_rank > 0 OR m.similarity >= 0.70
    ORDER BY m.exact DESC, (m.text_rank + coalesce(m.similarity, 0)) DESC,
             m.source_to DESC, m.batch_id, m.item_index
    LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.search_agent_memories(text,jsonb,text,text,timestamptz,timestamptz)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_agent_memories(text,jsonb,text,text,timestamptz,timestamptz)
    TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
