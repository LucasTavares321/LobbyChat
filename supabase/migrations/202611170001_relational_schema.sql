-- Initial normalized LobbyChat schema, applied to staging first.
-- Legacy lobbychat_state remains untouched as the compatibility source.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lc_schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lc_users (
  id BIGINT PRIMARY KEY,
  email TEXT NOT NULL,
  slug TEXT NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS lc_users_email_lower_uq ON public.lc_users (LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS lc_users_slug_lower_uq ON public.lc_users (LOWER(slug));

CREATE TABLE IF NOT EXISTS public.lc_user_profiles (
  user_id BIGINT PRIMARY KEY REFERENCES public.lc_users(id) ON DELETE CASCADE,
  avatar TEXT,
  bio TEXT NOT NULL DEFAULT '',
  country TEXT,
  favorite_games TEXT[] NOT NULL DEFAULT '{}',
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_user_platforms (
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_id, platform_id)
);

CREATE TABLE IF NOT EXISTS public.lc_posts (
  id BIGINT PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public',
  system_type TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_posts_author_created_idx ON public.lc_posts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS lc_posts_created_idx ON public.lc_posts (created_at DESC);
CREATE TABLE IF NOT EXISTS public.lc_post_comments (
  id BIGINT PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES public.lc_posts(id) ON DELETE CASCADE,
  author_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  parent_comment_id BIGINT REFERENCES public.lc_post_comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_post_comments_post_idx ON public.lc_post_comments (post_id, created_at);
CREATE TABLE IF NOT EXISTS public.lc_post_reactions (
  post_id BIGINT NOT NULL REFERENCES public.lc_posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL DEFAULT 'like',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id, reaction)
);
CREATE TABLE IF NOT EXISTS public.lc_post_saves (
  post_id BIGINT NOT NULL REFERENCES public.lc_posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.lc_friend_requests (
  id BIGINT PRIMARY KEY,
  from_user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  to_user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  CHECK (from_user_id <> to_user_id)
);
CREATE INDEX IF NOT EXISTS lc_friend_requests_recipient_idx ON public.lc_friend_requests (to_user_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS public.lc_friendships (
  user_a_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  user_b_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_a_id, user_b_id),
  CHECK (user_a_id < user_b_id)
);
CREATE TABLE IF NOT EXISTS public.lc_follows (
  follower_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  followed_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);
CREATE TABLE IF NOT EXISTS public.lc_user_blocks (
  blocker_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE TABLE IF NOT EXISTS public.lc_user_reports (
  id BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  reported_user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.lc_conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  title TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_conversation_members (
  conversation_id TEXT NOT NULL REFERENCES public.lc_conversations(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.lc_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.lc_conversations(id) ON DELETE CASCADE,
  sender_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  content TEXT NOT NULL DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL,
  edited_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_messages_conversation_sent_idx ON public.lc_messages (conversation_id, sent_at DESC);
CREATE TABLE IF NOT EXISTS public.lc_message_receipts (
  message_id TEXT NOT NULL REFERENCES public.lc_messages(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.lc_message_reactions (
  message_id TEXT NOT NULL REFERENCES public.lc_messages(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, user_id, reaction)
);

CREATE TABLE IF NOT EXISTS public.lc_notifications (
  id BIGINT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_notifications_user_created_idx ON public.lc_notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.lc_communities (
  id TEXT PRIMARY KEY,
  owner_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public',
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE public.lc_communities ALTER COLUMN owner_id DROP NOT NULL;
CREATE TABLE IF NOT EXISTS public.lc_community_members (
  community_id TEXT NOT NULL REFERENCES public.lc_communities(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (community_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.lc_community_posts (
  id BIGINT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES public.lc_communities(id) ON DELETE CASCADE,
  author_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_community_posts_feed_idx ON public.lc_community_posts (community_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.lc_community_comments (
  id BIGINT PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES public.lc_community_posts(id) ON DELETE CASCADE,
  author_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_forum_topics (
  id BIGINT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES public.lc_communities(id) ON DELETE CASCADE,
  author_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_forum_comments (
  id BIGINT PRIMARY KEY,
  topic_id BIGINT NOT NULL REFERENCES public.lc_forum_topics(id) ON DELETE CASCADE,
  author_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.lc_ads (
  id TEXT PRIMARY KEY,
  owner_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE public.lc_ads ALTER COLUMN id TYPE TEXT USING id::text;
CREATE TABLE IF NOT EXISTS public.lc_store_items (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  price_lobbypoints BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_user_inventory (
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES public.lc_store_items(id) ON DELETE RESTRICT,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS public.lc_wallet_transactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  amount BIGINT NOT NULL,
  transaction_type TEXT NOT NULL,
  reference_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS lc_wallet_transactions_user_created_idx ON public.lc_wallet_transactions (user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.lc_achievements (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.lc_user_achievements (
  user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL REFERENCES public.lc_achievements(id) ON DELETE RESTRICT,
  acquired_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_id, achievement_id)
);
CREATE TABLE IF NOT EXISTS public.lc_bug_reports (
  id BIGINT PRIMARY KEY,
  user_id BIGINT REFERENCES public.lc_users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'lc_schema_migrations', 'lc_users', 'lc_user_profiles', 'lc_user_platforms',
    'lc_posts', 'lc_post_comments', 'lc_post_reactions', 'lc_post_saves',
    'lc_friend_requests', 'lc_friendships', 'lc_follows', 'lc_user_blocks', 'lc_user_reports',
    'lc_conversations', 'lc_conversation_members', 'lc_messages', 'lc_message_receipts', 'lc_message_reactions',
    'lc_notifications', 'lc_communities', 'lc_community_members', 'lc_community_posts',
    'lc_community_comments', 'lc_forum_topics', 'lc_forum_comments', 'lc_ads', 'lc_store_items',
    'lc_user_inventory', 'lc_wallet_transactions', 'lc_achievements', 'lc_user_achievements', 'lc_bug_reports'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
  END LOOP;
END $$;

INSERT INTO public.lc_schema_migrations (version)
VALUES ('202611170001_relational_schema')
ON CONFLICT (version) DO NOTHING;

COMMIT;
