-- Relational per-user game statistics. The legacy JSON remains a compatibility copy.
-- LobbyChat normally creates this schema and backfills it automatically at server startup.
-- This file is retained for environments where database changes are applied manually.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lc_user_game_stats (
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  game_key TEXT NOT NULL,
  game_name TEXT NOT NULL,
  hours NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (hours >= 0),
  achievements INTEGER NOT NULL DEFAULT 0 CHECK (achievements >= 0),
  rank TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, game_key)
);
CREATE INDEX IF NOT EXISTS lc_user_game_stats_game_idx ON public.lc_user_game_stats (game_key);
CREATE INDEX IF NOT EXISTS lc_user_game_stats_user_idx ON public.lc_user_game_stats (user_id);
ALTER TABLE public.lc_user_game_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.lc_user_game_stats FROM PUBLIC, anon, authenticated;

INSERT INTO public.lc_schema_migrations (version, applied_at)
VALUES ('202611170013_game_stats_schema', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- Optional manual backfill for environments that do not use the server's automatic migration.
WITH source AS (
  SELECT entry.user_id_text::BIGINT AS user_id, item.stat, item.position
  FROM public.lobbychat_state state
  CROSS JOIN LATERAL jsonb_each(COALESCE(state.data->'stats', '{}'::jsonb)) AS entry(user_id_text, user_stats)
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(entry.user_stats)='array' THEN entry.user_stats ELSE '[]'::jsonb END)
    WITH ORDINALITY AS item(stat, position)
  WHERE state.id='main'
), normalized AS (
  SELECT DISTINCT ON (user_id, LOWER(COALESCE(NULLIF(BTRIM(stat->>'game'), ''), 'Jogo'))) user_id,
    COALESCE(NULLIF(BTRIM(stat->>'game'), ''), 'Jogo') AS game_name,
    GREATEST(CASE WHEN COALESCE(stat->>'hours','') ~ '^[0-9]+(\.[0-9]+)?$' THEN (stat->>'hours')::NUMERIC ELSE 0 END, 0) AS hours,
    GREATEST(CASE WHEN COALESCE(stat->>'achievements','') ~ '^[0-9]+$' THEN (stat->>'achievements')::INTEGER ELSE 0 END, 0) AS achievements,
    COALESCE(stat->>'rank','') AS rank,
    stat - 'game' - 'hours' - 'achievements' - 'rank' AS data
  FROM source
  ORDER BY user_id, LOWER(COALESCE(NULLIF(BTRIM(stat->>'game'), ''), 'Jogo')), position
)
INSERT INTO public.lc_user_game_stats (user_id,game_key,game_name,hours,achievements,rank,data)
SELECT user_id, LOWER(game_name), game_name, hours, achievements, rank, data
FROM normalized
ON CONFLICT (user_id,game_key) DO UPDATE SET game_name=EXCLUDED.game_name,hours=EXCLUDED.hours,
  achievements=EXCLUDED.achievements,rank=EXCLUDED.rank,data=EXCLUDED.data;

INSERT INTO public.lc_schema_migrations (version, applied_at)
VALUES ('202611170013_game_stats_backfill', NOW())
ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at;
