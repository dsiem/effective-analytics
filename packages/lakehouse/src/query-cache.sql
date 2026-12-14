CREATE TABLE IF NOT EXISTS public.effective_query_cache (
  namespace text NOT NULL,
  cache_key text NOT NULL,
  claim uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  payload text,
  PRIMARY KEY (namespace, cache_key)
);

CREATE INDEX IF NOT EXISTS effective_query_cache_expiry
  ON public.effective_query_cache (expires_at);
