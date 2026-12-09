-- Staging-first relational wallet state. The legacy JSON remains a compatibility copy.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lc_user_wallets (
  user_id BIGINT PRIMARY KEY REFERENCES public.lc_users(id) ON DELETE CASCADE,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS lc_wallet_transactions_reference_uq
  ON public.lc_wallet_transactions (user_id, transaction_type, reference_id)
  WHERE reference_id IS NOT NULL;

ALTER TABLE public.lc_user_wallets ENABLE ROW LEVEL SECURITY;

INSERT INTO public.lc_schema_migrations (version, applied_at)
VALUES ('202611170009_economy_schema', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
