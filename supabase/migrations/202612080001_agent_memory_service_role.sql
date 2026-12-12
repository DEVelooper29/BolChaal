-- Allow the worker to reuse the backend credential on development projects.
GRANT USAGE ON SCHEMA extensions TO service_role;
GRANT INSERT ON public.agent_memories TO service_role;
GRANT SELECT (user_id, batch_id, item_index) ON public.agent_memories TO service_role;
