-- Stable application IDs for user-account reports, preserving the legacy admin URLs.
BEGIN;

ALTER TABLE public.lc_user_reports ADD COLUMN IF NOT EXISTS external_id TEXT;
UPDATE public.lc_user_reports
  SET external_id = COALESCE(NULLIF(data->>'id',''), 'legacy-user-report-' || id::text)
  WHERE external_id IS NULL;
ALTER TABLE public.lc_user_reports ALTER COLUMN external_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lc_user_reports_external_id_uq ON public.lc_user_reports (external_id);

INSERT INTO public.lc_schema_migrations (version, applied_at)
VALUES ('202611170011_reports_schema', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
