-- Backend-only state: users access this data through the authenticated Node API.
-- Submit this entire file as one query (atomic PostgreSQL implicit transaction).
CREATE TABLE IF NOT EXISTS public.lobbychat_state (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.lobbychat_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.lobbychat_state FROM PUBLIC, anon, authenticated;

-- No client policies: the backend connects as the table owner / BYPASSRLS role.
