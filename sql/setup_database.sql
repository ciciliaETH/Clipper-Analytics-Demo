-- =============================================================================
-- CLIPPER DASHBOARD - COMPLETE DATABASE SETUP
-- =============================================================================
-- Generated: 2026-03-20
--
-- INSTRUKSI:
-- 1. Buka Supabase SQL Editor
-- 2. Copy-paste seluruh isi file ini
-- 3. Klik "Run" - selesai!
--
-- File ini IDEMPOTENT (aman di-run ulang tanpa error).
-- Semua tabel, fungsi, trigger, policy, dan view akan dibuat.
-- =============================================================================

-- ============================
-- 0) EXTENSIONS
-- ============================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================
-- 1) HELPER FUNCTIONS
-- ============================

-- Strip @ prefix and lowercase
CREATE OR REPLACE FUNCTION public.strip_at_lower(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t IS NULL THEN NULL ELSE lower(regexp_replace(t, '^@+', '')) END
$$;

-- Generic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Generate unique username
CREATE OR REPLACE FUNCTION public.gen_unique_username(p_base TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  base TEXT := regexp_replace(lower(coalesce(p_base,'user')),'[^a-z0-9_\.\-]','', 'g');
  candidate TEXT := left(base, 24);
  tries INT := 0;
BEGIN
  IF candidate = '' THEN candidate := 'user'; END IF;
  LOOP
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.users u WHERE u.username = candidate);
    tries := tries + 1;
    candidate := left(base, 20) || '-' || substr(md5(random()::text), 1, 4);
    IF tries > 10 THEN
      candidate := left(base, 16) || '-' || substr(md5(now()::text), 1, 8);
      EXIT;
    END IF;
  END LOOP;
  RETURN candidate;
END;
$$;

-- =============================================================================
-- 2) CORE TABLES
-- =============================================================================

-- ======
-- USERS
-- ======
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT,
  username TEXT,
  role TEXT NOT NULL DEFAULT 'umum' CHECK (role IN ('admin','karyawan','umum','leader','super_admin')),
  full_name TEXT,
  tiktok_username TEXT,
  instagram_username TEXT,
  youtube_channel_id TEXT,
  tiktok_sec_uid TEXT,
  profile_picture_url TEXT,
  is_hidden BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_username_key ON public.users((lower(username))) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON public.users((lower(email))) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_tiktok_sec_uid ON public.users(tiktok_sec_uid);

-- ============================
-- USER HANDLE / CHANNEL MAPS
-- ============================
CREATE TABLE IF NOT EXISTS public.user_tiktok_usernames (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS idx_user_tiktok_usernames_username ON public.user_tiktok_usernames((lower(tiktok_username)));

CREATE TABLE IF NOT EXISTS public.user_instagram_usernames (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instagram_username TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, instagram_username)
);
CREATE INDEX IF NOT EXISTS idx_user_instagram_usernames_username ON public.user_instagram_usernames((lower(instagram_username)));

CREATE TABLE IF NOT EXISTS public.user_youtube_channels (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  youtube_channel_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, youtube_channel_id)
);
CREATE INDEX IF NOT EXISTS idx_user_youtube_channels_channel ON public.user_youtube_channels(youtube_channel_id);

CREATE TABLE IF NOT EXISTS public.user_youtube_usernames (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  youtube_username TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, youtube_username)
);
CREATE INDEX IF NOT EXISTS idx_user_youtube_usernames_username ON public.user_youtube_usernames((lower(youtube_username)));

-- ====================
-- INSTAGRAM USER IDS
-- ====================
CREATE TABLE IF NOT EXISTS public.instagram_user_ids (
  instagram_username TEXT PRIMARY KEY,
  instagram_user_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_instagram_user_ids_user ON public.instagram_user_ids((lower(instagram_username)));

-- =============================================================================
-- 3) SOCIAL METRICS
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.social_metrics (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok','instagram','youtube')),
  followers INTEGER DEFAULT 0,
  likes INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0,
  comments INTEGER DEFAULT 0,
  shares INTEGER DEFAULT 0,
  saves INTEGER DEFAULT 0,
  last_updated TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_social_metrics_user_platform ON public.social_metrics(user_id, platform);

ALTER TABLE public.social_metrics ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='social_metrics' AND policyname='Users can update own metrics') THEN
    CREATE POLICY "Users can update own metrics" ON public.social_metrics FOR UPDATE USING (user_id = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='social_metrics' AND policyname='Admin can insert all metrics') THEN
    CREATE POLICY "Admin can insert all metrics" ON public.social_metrics FOR INSERT
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='social_metrics' AND policyname='Admin can update all metrics') THEN
    CREATE POLICY "Admin can update all metrics" ON public.social_metrics FOR UPDATE
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- History snapshots (append-only)
CREATE TABLE IF NOT EXISTS public.social_metrics_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  followers INTEGER DEFAULT 0,
  likes INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0,
  comments INTEGER DEFAULT 0,
  shares INTEGER DEFAULT 0,
  saves INTEGER DEFAULT 0,
  captured_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sm_hist_user_platform ON public.social_metrics_history(user_id, platform);
CREATE INDEX IF NOT EXISTS idx_sm_hist_captured_at ON public.social_metrics_history(captured_at DESC);

-- =============================================================================
-- 4) POSTS TABLES (TikTok, Instagram, YouTube)
-- =============================================================================

-- ======================
-- TIKTOK POSTS (DAILY)
-- ======================
CREATE TABLE IF NOT EXISTS public.tiktok_posts_daily (
  video_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  sec_uid TEXT,
  post_date DATE,
  taken_at TIMESTAMPTZ,
  title TEXT,
  comment_count INTEGER DEFAULT 0,
  play_count INTEGER DEFAULT 0,
  share_count INTEGER DEFAULT 0,
  digg_count INTEGER DEFAULT 0,
  save_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tiktok_posts_daily_username ON public.tiktok_posts_daily(username);
CREATE INDEX IF NOT EXISTS idx_tiktok_posts_daily_post_date ON public.tiktok_posts_daily(post_date);
CREATE INDEX IF NOT EXISTS idx_tiktok_posts_daily_taken_at ON public.tiktok_posts_daily(taken_at);
CREATE INDEX IF NOT EXISTS idx_tiktok_posts_daily_username_taken_at ON public.tiktok_posts_daily(username, taken_at);

-- TIKTOK POST METRICS HISTORY
CREATE TABLE IF NOT EXISTS public.tiktok_post_metrics_history (
  id BIGSERIAL PRIMARY KEY,
  post_id TEXT NOT NULL,
  username TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  play_count BIGINT DEFAULT 0,
  digg_count BIGINT DEFAULT 0,
  comment_count BIGINT DEFAULT 0,
  share_count BIGINT DEFAULT 0,
  save_count BIGINT DEFAULT 0,
  taken_at TIMESTAMPTZ,
  post_date DATE
);
CREATE INDEX IF NOT EXISTS idx_tt_post_hist_post_time ON public.tiktok_post_metrics_history(post_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_tt_post_hist_user_time ON public.tiktok_post_metrics_history(username, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_tt_post_hist_captured ON public.tiktok_post_metrics_history(captured_at DESC);

ALTER TABLE public.tiktok_post_metrics_history ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tiktok_post_metrics_history' AND policyname='Public read tt post history') THEN
    CREATE POLICY "Public read tt post history" ON public.tiktok_post_metrics_history FOR SELECT USING (true);
  END IF;
END $$;

-- =========================
-- INSTAGRAM POSTS (DAILY)
-- =========================
CREATE TABLE IF NOT EXISTS public.instagram_posts_daily (
  id TEXT PRIMARY KEY,
  code TEXT,
  username TEXT NOT NULL,
  post_date DATE,
  taken_at TIMESTAMPTZ,
  play_count BIGINT DEFAULT 0,
  like_count BIGINT DEFAULT 0,
  comment_count BIGINT DEFAULT 0,
  caption TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_user_date ON public.instagram_posts_daily(username, post_date);
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_post_date ON public.instagram_posts_daily(post_date);
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_taken_at ON public.instagram_posts_daily(taken_at);
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_username_taken_at ON public.instagram_posts_daily(username, taken_at);
CREATE INDEX IF NOT EXISTS idx_ig_posts_username_date ON public.instagram_posts_daily(username, post_date);
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_caption_gin ON public.instagram_posts_daily USING GIN (to_tsvector('simple', COALESCE(caption, '')));
CREATE INDEX IF NOT EXISTS idx_instagram_posts_daily_caption ON public.instagram_posts_daily(caption) WHERE caption IS NOT NULL;

ALTER TABLE public.instagram_posts_daily ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read instagram_posts_daily' AND tablename='instagram_posts_daily') THEN
    CREATE POLICY "Public read instagram_posts_daily" ON public.instagram_posts_daily FOR SELECT USING (true);
  END IF;
END $$;

-- INSTAGRAM POST METRICS HISTORY
CREATE TABLE IF NOT EXISTS public.instagram_post_metrics_history (
  id BIGSERIAL PRIMARY KEY,
  post_id TEXT NOT NULL,
  username TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  play_count BIGINT DEFAULT 0,
  like_count BIGINT DEFAULT 0,
  comment_count BIGINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ig_post_hist_post_time ON public.instagram_post_metrics_history(post_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_ig_post_hist_user_time ON public.instagram_post_metrics_history(username, captured_at DESC);

ALTER TABLE public.instagram_post_metrics_history ENABLE ROW LEVEL SECURITY;

-- =======================
-- YOUTUBE POSTS (DAILY)
-- =======================
CREATE TABLE IF NOT EXISTS public.youtube_posts_daily (
  id TEXT NOT NULL,         -- user_id as text
  video_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  title TEXT,
  post_date DATE NOT NULL,
  views BIGINT DEFAULT 0,
  likes BIGINT DEFAULT 0,
  comments BIGINT DEFAULT 0,
  shortcode TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_channel_id ON public.youtube_posts_daily(channel_id);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_post_date ON public.youtube_posts_daily(post_date);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_channel_date ON public.youtube_posts_daily(channel_id, post_date);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_user ON public.youtube_posts_daily(id);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_shortcode ON public.youtube_posts_daily(shortcode);
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_title_gin ON public.youtube_posts_daily USING GIN (to_tsvector('simple', COALESCE(title, '')));
CREATE INDEX IF NOT EXISTS idx_youtube_posts_daily_title ON public.youtube_posts_daily(title) WHERE title IS NOT NULL;

ALTER TABLE public.youtube_posts_daily ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read youtube_posts_daily' AND tablename='youtube_posts_daily') THEN
    CREATE POLICY "Public read youtube_posts_daily" ON public.youtube_posts_daily FOR SELECT USING (true);
  END IF;
END $$;

-- =============================================================================
-- 5) CAMPAIGNS
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  required_hashtags TEXT[],
  start_date DATE,
  end_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_campaigns_required_hashtags ON public.campaigns USING GIN (required_hashtags) WHERE required_hashtags IS NOT NULL;

ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage campaigns' AND tablename='campaigns') THEN
    CREATE POLICY "Admin manage campaigns" ON public.campaigns FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Campaign Prizes
CREATE TABLE IF NOT EXISTS public.campaign_prizes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL UNIQUE REFERENCES public.campaigns(id) ON DELETE CASCADE,
  first_prize BIGINT NOT NULL DEFAULT 0,
  second_prize BIGINT NOT NULL DEFAULT 0,
  third_prize BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_campaign_prizes_campaign ON public.campaign_prizes(campaign_id);

ALTER TABLE public.campaign_prizes ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='campaign_prizes' AND policyname='Admin manage campaign_prizes') THEN
    CREATE POLICY "Admin manage campaign_prizes" ON public.campaign_prizes FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- =============================================================================
-- 6) CAMPAIGN PARTICIPANTS (per platform)
-- =============================================================================

-- TikTok Campaign Participants
CREATE TABLE IF NOT EXISTS public.campaign_participants (
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (campaign_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS idx_campaign_participants_campaign ON public.campaign_participants(campaign_id);
CREATE INDEX IF NOT EXISTS idx_campaign_participants_username ON public.campaign_participants(tiktok_username);

ALTER TABLE public.campaign_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage campaign_participants' AND tablename='campaign_participants') THEN
    CREATE POLICY "Admin manage campaign_participants" ON public.campaign_participants FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Instagram Campaign Participants
CREATE TABLE IF NOT EXISTS public.campaign_instagram_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  instagram_username TEXT NOT NULL,
  followers BIGINT DEFAULT 0,
  likes BIGINT DEFAULT 0,
  comments BIGINT DEFAULT 0,
  views BIGINT DEFAULT 0,
  posts_total INTEGER DEFAULT 0,
  metrics_json JSONB,
  last_refreshed TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_ig_participant ON public.campaign_instagram_participants(campaign_id, instagram_username);
CREATE INDEX IF NOT EXISTS idx_campaign_ig_participants_campaign ON public.campaign_instagram_participants(campaign_id);
CREATE INDEX IF NOT EXISTS idx_campaign_ig_participants_username ON public.campaign_instagram_participants(instagram_username);

ALTER TABLE public.campaign_instagram_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage campaign_instagram_participants' AND tablename='campaign_instagram_participants') THEN
    CREATE POLICY "Admin manage campaign_instagram_participants" ON public.campaign_instagram_participants FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- YouTube Campaign Participants
CREATE TABLE IF NOT EXISTS public.campaign_youtube_participants (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  youtube_channel_id TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(campaign_id, youtube_channel_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_youtube_parts_campaign ON public.campaign_youtube_participants(campaign_id);

ALTER TABLE public.campaign_youtube_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read campaign_youtube_participants' AND tablename='campaign_youtube_participants') THEN
    CREATE POLICY "Public read campaign_youtube_participants" ON public.campaign_youtube_participants FOR SELECT USING (true);
  END IF;
END $$;

-- =============================================================================
-- 7) EMPLOYEE MANAGEMENT
-- =============================================================================

-- Employee Groups (assignment to campaigns)
CREATE TABLE IF NOT EXISTS public.employee_groups (
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  is_head BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (campaign_id, employee_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_groups_pair ON public.employee_groups(employee_id, campaign_id);

ALTER TABLE public.employee_groups ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage employee_groups' AND tablename='employee_groups') THEN
    CREATE POLICY "Admin manage employee_groups" ON public.employee_groups FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Employee TikTok Participants (legacy single-table)
CREATE TABLE IF NOT EXISTS public.employee_participants (
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (employee_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS idx_employee_participants_username ON public.employee_participants((lower(tiktok_username)));

-- Employee TikTok Participants (per campaign)
CREATE TABLE IF NOT EXISTS public.employee_tiktok_participants (
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (employee_id, campaign_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS employee_tiktok_participants_campaign_idx ON public.employee_tiktok_participants(campaign_id);
CREATE INDEX IF NOT EXISTS employee_tiktok_participants_username_idx ON public.employee_tiktok_participants(tiktok_username);

ALTER TABLE public.employee_tiktok_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage employee_tiktok_participants' AND tablename='employee_tiktok_participants') THEN
    CREATE POLICY "Admin manage employee_tiktok_participants" ON public.employee_tiktok_participants FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Employee Instagram Participants (per campaign)
CREATE TABLE IF NOT EXISTS public.employee_instagram_participants (
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  instagram_username TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (employee_id, campaign_id, instagram_username)
);
CREATE INDEX IF NOT EXISTS employee_instagram_participants_campaign_idx ON public.employee_instagram_participants(campaign_id);
CREATE INDEX IF NOT EXISTS employee_instagram_participants_username_idx ON public.employee_instagram_participants(instagram_username);

ALTER TABLE public.employee_instagram_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage employee_instagram_participants' AND tablename='employee_instagram_participants') THEN
    CREATE POLICY "Admin manage employee_instagram_participants" ON public.employee_instagram_participants FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Employee YouTube Participants (per campaign)
CREATE TABLE IF NOT EXISTS public.employee_youtube_participants (
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  youtube_channel_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (employee_id, campaign_id, youtube_channel_id)
);
CREATE INDEX IF NOT EXISTS idx_emp_youtube_parts_campaign ON public.employee_youtube_participants(campaign_id);

ALTER TABLE public.employee_youtube_participants ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read employee_youtube_participants' AND tablename='employee_youtube_participants') THEN
    CREATE POLICY "Public read employee_youtube_participants" ON public.employee_youtube_participants FOR SELECT USING (true);
  END IF;
END $$;

-- User YouTube Channels RLS
ALTER TABLE public.user_youtube_channels ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read user_youtube_channels' AND tablename='user_youtube_channels') THEN
    CREATE POLICY "Public read user_youtube_channels" ON public.user_youtube_channels FOR SELECT USING (true);
  END IF;
END $$;

-- Instagram User IDs RLS
ALTER TABLE public.instagram_user_ids ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- 8) GROUPS
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.group_members (
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT DEFAULT 'member',
  added_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (group_id, employee_id)
);

CREATE TABLE IF NOT EXISTS public.group_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (group_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS idx_group_participants_group ON public.group_participants(group_id);
CREATE INDEX IF NOT EXISTS idx_group_participants_username ON public.group_participants(tiktok_username);

CREATE TABLE IF NOT EXISTS public.group_participant_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  followers BIGINT DEFAULT 0,
  views BIGINT DEFAULT 0,
  likes BIGINT DEFAULT 0,
  comments BIGINT DEFAULT 0,
  shares BIGINT DEFAULT 0,
  saves BIGINT DEFAULT 0,
  posts_total INTEGER DEFAULT 0,
  metrics_json JSONB,
  last_refreshed TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (group_id, tiktok_username)
);
CREATE INDEX IF NOT EXISTS idx_group_participant_snapshots_group ON public.group_participant_snapshots(group_id);
CREATE INDEX IF NOT EXISTS idx_group_participant_snapshots_username ON public.group_participant_snapshots(tiktok_username);

-- Groups RLS
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_participant_snapshots ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage groups' AND tablename='groups') THEN
    CREATE POLICY "Admin manage groups" ON public.groups FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage group_members' AND tablename='group_members') THEN
    CREATE POLICY "Admin manage group_members" ON public.group_members FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage group_participants' AND tablename='group_participants') THEN
    CREATE POLICY "Admin manage group_participants" ON public.group_participants FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage group_participant_snapshots' AND tablename='group_participant_snapshots') THEN
    CREATE POLICY "Admin manage group_participant_snapshots" ON public.group_participant_snapshots FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
END $$;

-- Group Leaderboard View
CREATE OR REPLACE VIEW public.group_leaderboard AS
SELECT
  gps.group_id,
  gps.tiktok_username,
  gps.followers,
  gps.views,
  gps.likes,
  gps.comments,
  gps.shares,
  gps.saves,
  gps.posts_total,
  (COALESCE(gps.views,0)+COALESCE(gps.likes,0)+COALESCE(gps.comments,0)+COALESCE(gps.shares,0)+COALESCE(gps.saves,0)) AS total,
  gps.last_refreshed
FROM public.group_participant_snapshots gps;

-- =============================================================================
-- 9) CAMPAIGN SNAPSHOTS (for accrual tracking)
-- =============================================================================

-- TikTok Campaign Snapshot
CREATE TABLE IF NOT EXISTS public.campaign_tiktok_participants_snapshot (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  tiktok_username TEXT NOT NULL,
  snapshot_date DATE NOT NULL,
  aweme_id TEXT NOT NULL,
  play_count BIGINT DEFAULT 0,
  digg_count BIGINT DEFAULT 0,
  comment_count BIGINT DEFAULT 0,
  share_count BIGINT DEFAULT 0,
  save_count BIGINT DEFAULT 0,
  post_date DATE,
  taken_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(campaign_id, tiktok_username, aweme_id, snapshot_date)
);
CREATE INDEX IF NOT EXISTS idx_tt_snapshot_campaign_date ON public.campaign_tiktok_participants_snapshot(campaign_id, snapshot_date DESC);
CREATE INDEX IF NOT EXISTS idx_tt_snapshot_username ON public.campaign_tiktok_participants_snapshot(tiktok_username);
CREATE INDEX IF NOT EXISTS idx_tt_snapshot_video ON public.campaign_tiktok_participants_snapshot(aweme_id, snapshot_date DESC);

ALTER TABLE public.campaign_tiktok_participants_snapshot ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage tt snapshots' AND tablename='campaign_tiktok_participants_snapshot') THEN
    CREATE POLICY "Admin manage tt snapshots" ON public.campaign_tiktok_participants_snapshot FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read tt snapshots' AND tablename='campaign_tiktok_participants_snapshot') THEN
    CREATE POLICY "Public read tt snapshots" ON public.campaign_tiktok_participants_snapshot FOR SELECT USING (true);
  END IF;
END $$;

-- Instagram Campaign Snapshot
CREATE TABLE IF NOT EXISTS public.campaign_instagram_participants_snapshot (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  instagram_username TEXT NOT NULL,
  snapshot_date DATE NOT NULL,
  post_id TEXT NOT NULL,
  play_count BIGINT DEFAULT 0,
  like_count BIGINT DEFAULT 0,
  comment_count BIGINT DEFAULT 0,
  post_date DATE,
  taken_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(campaign_id, instagram_username, post_id, snapshot_date)
);
CREATE INDEX IF NOT EXISTS idx_ig_snapshot_campaign_date ON public.campaign_instagram_participants_snapshot(campaign_id, snapshot_date DESC);
CREATE INDEX IF NOT EXISTS idx_ig_snapshot_username ON public.campaign_instagram_participants_snapshot(instagram_username);
CREATE INDEX IF NOT EXISTS idx_ig_snapshot_post ON public.campaign_instagram_participants_snapshot(post_id, snapshot_date DESC);

ALTER TABLE public.campaign_instagram_participants_snapshot ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Admin manage ig snapshots' AND tablename='campaign_instagram_participants_snapshot') THEN
    CREATE POLICY "Admin manage ig snapshots" ON public.campaign_instagram_participants_snapshot FOR ALL
      USING ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin')
      WITH CHECK ((SELECT role FROM public.users WHERE id = auth.uid()) = 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='Public read ig snapshots' AND tablename='campaign_instagram_participants_snapshot') THEN
    CREATE POLICY "Public read ig snapshots" ON public.campaign_instagram_participants_snapshot FOR SELECT USING (true);
  END IF;
END $$;

-- =============================================================================
-- 10) HISTORICAL DATA TABLES
-- =============================================================================

-- Weekly Historical Data
CREATE TABLE IF NOT EXISTS public.weekly_historical_data (
  id BIGSERIAL PRIMARY KEY,
  week_label TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  week_num INTEGER NOT NULL,
  campaign_id TEXT,
  group_name TEXT,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'all')),
  views BIGINT DEFAULT 0,
  likes BIGINT DEFAULT 0,
  comments BIGINT DEFAULT 0,
  shares BIGINT DEFAULT 0,
  saves BIGINT DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(week_label, year, month, week_num, campaign_id, platform)
);
CREATE INDEX IF NOT EXISTS idx_weekly_hist_dates ON public.weekly_historical_data(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_weekly_hist_campaign ON public.weekly_historical_data(campaign_id);
CREATE INDEX IF NOT EXISTS idx_weekly_hist_platform ON public.weekly_historical_data(platform);
CREATE INDEX IF NOT EXISTS idx_weekly_hist_year_month ON public.weekly_historical_data(year, month);

ALTER TABLE public.weekly_historical_data ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='weekly_historical_data' AND policyname='Allow public read on weekly_historical_data') THEN
    CREATE POLICY "Allow public read on weekly_historical_data" ON public.weekly_historical_data FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='weekly_historical_data' AND policyname='Allow authenticated write on weekly_historical_data') THEN
    CREATE POLICY "Allow authenticated write on weekly_historical_data" ON public.weekly_historical_data FOR ALL USING (auth.role() = 'authenticated');
  END IF;
END $$;

-- Employee Historical Metrics
CREATE TABLE IF NOT EXISTS public.employee_historical_metrics (
  id SERIAL PRIMARY KEY,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'all')),
  views BIGINT DEFAULT 0,
  likes BIGINT DEFAULT 0,
  comments BIGINT DEFAULT 0,
  shares BIGINT DEFAULT 0,
  saves BIGINT DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT valid_date_range CHECK (start_date <= end_date),
  CONSTRAINT unique_period_platform UNIQUE (start_date, end_date, platform)
);
CREATE INDEX IF NOT EXISTS idx_employee_historical_dates ON public.employee_historical_metrics(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_employee_historical_platform ON public.employee_historical_metrics(platform);
CREATE INDEX IF NOT EXISTS idx_employee_historical_id ON public.employee_historical_metrics(id);

ALTER TABLE public.employee_historical_metrics ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='employee_historical_metrics' AND policyname='Allow read access to all authenticated users') THEN
    CREATE POLICY "Allow read access to all authenticated users" ON public.employee_historical_metrics FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='employee_historical_metrics' AND policyname='Allow write access to authenticated users') THEN
    CREATE POLICY "Allow write access to authenticated users" ON public.employee_historical_metrics FOR ALL USING (auth.role() = 'authenticated');
  END IF;
END $$;

-- =============================================================================
-- 11) ANALYTICS & TRACKING
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.analytics_tracked_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform TEXT NOT NULL CHECK (platform IN ('tiktok','instagram')),
  username TEXT NOT NULL,
  label TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(platform, username)
);
CREATE INDEX IF NOT EXISTS idx_analytics_tracked_platform ON public.analytics_tracked_accounts(platform);

ALTER TABLE public.analytics_tracked_accounts ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname='admin_analytics_tracked' AND tablename='analytics_tracked_accounts') THEN
    CREATE POLICY admin_analytics_tracked ON public.analytics_tracked_accounts FOR ALL USING (
      EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin','super_admin'))
    );
  END IF;
END $$;

-- =============================================================================
-- 12) REFRESH RETRY QUEUE
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.refresh_retry_queue (
  platform TEXT NOT NULL CHECK (platform IN ('tiktok','instagram','youtube')),
  username TEXT NOT NULL,
  last_error TEXT,
  retry_count INTEGER DEFAULT 0,
  last_error_at TIMESTAMPTZ,
  next_retry_at TIMESTAMPTZ,
  PRIMARY KEY (platform, username)
);
CREATE INDEX IF NOT EXISTS idx_refresh_retry_queue_due ON public.refresh_retry_queue(platform, next_retry_at);

-- =============================================================================
-- 13) TRIGGER FUNCTIONS
-- =============================================================================

-- Auto-create user profile when auth user is created
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := NEW.email;
  v_username TEXT := NULL;
BEGIN
  IF v_email IS NOT NULL THEN
    v_username := public.gen_unique_username(split_part(v_email,'@',1));
  ELSE
    v_username := public.gen_unique_username('user');
  END IF;

  INSERT INTO public.users (id, email, username, role)
  VALUES (NEW.id, v_email, v_username, 'umum')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;

  RETURN NEW;
END;
$$;

-- Instagram post snapshot trigger function
CREATE OR REPLACE FUNCTION public.fn_log_instagram_post_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.instagram_post_metrics_history (post_id, username, captured_at, play_count, like_count, comment_count)
  VALUES (NEW.id, NEW.username, NOW(), NEW.play_count, NEW.like_count, NEW.comment_count);
  RETURN NEW;
END;
$$;

-- TikTok post snapshot trigger function
CREATE OR REPLACE FUNCTION public.fn_log_tiktok_post_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.tiktok_post_metrics_history (
    post_id, username, captured_at, play_count, digg_count, comment_count, share_count, save_count, taken_at, post_date
  )
  VALUES (
    NEW.video_id, NEW.username, NOW(), NEW.play_count, NEW.digg_count, NEW.comment_count, NEW.share_count, NEW.save_count, NEW.taken_at, NEW.post_date
  );
  RETURN NEW;
END;
$$;

-- Protect Instagram existing fields from NULL overwrite
CREATE OR REPLACE FUNCTION public.protect_instagram_existing_fields()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.taken_at IS NULL AND OLD.taken_at IS NOT NULL THEN
    NEW.taken_at := OLD.taken_at;
  END IF;
  IF NEW.post_date IS NULL AND OLD.post_date IS NOT NULL THEN
    NEW.post_date := OLD.post_date;
  END IF;
  IF (NEW.caption IS NULL OR NEW.caption = '') AND OLD.caption IS NOT NULL AND OLD.caption != '' THEN
    NEW.caption := OLD.caption;
  END IF;
  IF NEW.code IS NULL AND OLD.code IS NOT NULL THEN
    NEW.code := OLD.code;
  END IF;
  RETURN NEW;
END;
$$;

-- Instagram username normalization triggers
CREATE OR REPLACE FUNCTION public.trg_norm_ig_posts_fn()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  NEW.username := strip_at_lower(NEW.username);
  RETURN NEW;
END$$;

CREATE OR REPLACE FUNCTION public.trg_norm_map_fn()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  NEW.instagram_username := strip_at_lower(NEW.instagram_username);
  RETURN NEW;
END$$;

CREATE OR REPLACE FUNCTION public.trg_norm_users_ig_fn()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NEW.instagram_username IS NOT NULL THEN
    NEW.instagram_username := strip_at_lower(NEW.instagram_username);
  END IF;
  RETURN NEW;
END$$;

-- Weekly historical updated_at trigger
CREATE OR REPLACE FUNCTION public.update_weekly_historical_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Employee historical metrics updated_at trigger
CREATE OR REPLACE FUNCTION public.update_employee_historical_metrics_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Parse Indonesian week label
CREATE OR REPLACE FUNCTION public.parse_week_label(label TEXT, year_val INTEGER)
RETURNS TABLE(start_date DATE, end_date DATE, month_num INTEGER, week_num INTEGER) AS $$
DECLARE
  month_name TEXT;
  week_str TEXT;
  week_number INTEGER;
  month_number INTEGER;
  week_start DATE;
BEGIN
  week_str := SUBSTRING(label FROM 'W(\d+)');
  month_name := TRIM(SUBSTRING(label FROM 'W\d+\s+(.+)'));
  week_number := week_str::INTEGER;

  month_number := CASE LOWER(month_name)
    WHEN 'januari' THEN 1
    WHEN 'februari' THEN 2
    WHEN 'maret' THEN 3
    WHEN 'april' THEN 4
    WHEN 'mei' THEN 5
    WHEN 'juni' THEN 6
    WHEN 'juli' THEN 7
    WHEN 'agustus' THEN 8
    WHEN 'september' THEN 9
    WHEN 'oktober' THEN 10
    WHEN 'november' THEN 11
    WHEN 'desember' THEN 12
    ELSE NULL
  END;

  IF month_number IS NULL THEN
    RAISE EXCEPTION 'Invalid month name: %', month_name;
  END IF;

  week_start := DATE(year_val || '-' || month_number || '-01') + ((week_number - 1) * 7);

  RETURN QUERY SELECT
    week_start AS start_date,
    LEAST(week_start + 6, (DATE(year_val || '-' || month_number || '-01') + INTERVAL '1 month' - INTERVAL '1 day')::DATE) AS end_date,
    month_number AS month_num,
    week_number AS week_num;
END;
$$ LANGUAGE plpgsql;

-- Upsert group participant snapshot
CREATE OR REPLACE FUNCTION public.upsert_group_participant_snapshot(
  p_group_id UUID,
  p_tiktok_username TEXT,
  p_followers BIGINT,
  p_views BIGINT,
  p_likes BIGINT,
  p_comments BIGINT,
  p_shares BIGINT,
  p_saves BIGINT,
  p_posts_total INTEGER,
  p_metrics_json JSONB DEFAULT NULL
) RETURNS VOID AS $$
BEGIN
  INSERT INTO public.group_participant_snapshots (
    group_id, tiktok_username, followers, views, likes, comments, shares, saves, posts_total, metrics_json, last_refreshed
  ) VALUES (
    p_group_id, LOWER(REGEXP_REPLACE(p_tiktok_username, '^@', '')), p_followers, p_views, p_likes, p_comments, p_shares, p_saves, p_posts_total, p_metrics_json, NOW()
  )
  ON CONFLICT (group_id, tiktok_username) DO UPDATE SET
    followers = EXCLUDED.followers,
    views = EXCLUDED.views,
    likes = EXCLUDED.likes,
    comments = EXCLUDED.comments,
    shares = EXCLUDED.shares,
    saves = EXCLUDED.saves,
    posts_total = EXCLUDED.posts_total,
    metrics_json = EXCLUDED.metrics_json,
    last_refreshed = NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =============================================================================
-- 14) AUTO-SYNC TRIGGER FUNCTIONS (Employee Participants)
-- =============================================================================

-- TikTok: Auto-insert to employee_tiktok_participants when username added
CREATE OR REPLACE FUNCTION public.fn_sync_tiktok_username_insert()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.employee_tiktok_participants (employee_id, campaign_id, tiktok_username, created_at)
  SELECT NEW.user_id, c.id, NEW.tiktok_username, NOW()
  FROM public.campaigns c
  ON CONFLICT (employee_id, campaign_id, tiktok_username) DO NOTHING;
  RETURN NEW;
END;
$$;

-- TikTok: Auto-delete from employee_tiktok_participants when username removed
CREATE OR REPLACE FUNCTION public.fn_sync_tiktok_username_delete()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM public.employee_tiktok_participants
  WHERE employee_id = OLD.user_id AND tiktok_username = OLD.tiktok_username;
  RETURN OLD;
END;
$$;

-- TikTok: Auto-update employee_tiktok_participants when username changed
CREATE OR REPLACE FUNCTION public.fn_sync_tiktok_username_update()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.tiktok_username != NEW.tiktok_username THEN
    UPDATE public.employee_tiktok_participants
    SET tiktok_username = NEW.tiktok_username
    WHERE employee_id = NEW.user_id AND tiktok_username = OLD.tiktok_username;
  END IF;
  RETURN NEW;
END;
$$;

-- Instagram: Auto-insert to employee_instagram_participants when username added
CREATE OR REPLACE FUNCTION public.fn_sync_instagram_username_insert()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.employee_instagram_participants (employee_id, campaign_id, instagram_username, created_at)
  SELECT NEW.user_id, c.id, NEW.instagram_username, NOW()
  FROM public.campaigns c
  ON CONFLICT (employee_id, campaign_id, instagram_username) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Instagram: Auto-delete from employee_instagram_participants when username removed
CREATE OR REPLACE FUNCTION public.fn_sync_instagram_username_delete()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM public.employee_instagram_participants
  WHERE employee_id = OLD.user_id AND instagram_username = OLD.instagram_username;
  RETURN OLD;
END;
$$;

-- Instagram: Auto-update employee_instagram_participants when username changed
CREATE OR REPLACE FUNCTION public.fn_sync_instagram_username_update()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.instagram_username != NEW.instagram_username THEN
    UPDATE public.employee_instagram_participants
    SET instagram_username = NEW.instagram_username
    WHERE employee_id = NEW.user_id AND instagram_username = OLD.instagram_username;
  END IF;
  RETURN NEW;
END;
$$;

-- Campaign: Auto-populate new campaign with existing usernames
CREATE OR REPLACE FUNCTION public.fn_sync_new_campaign_participants()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Populate TikTok participants
  INSERT INTO public.employee_tiktok_participants (employee_id, campaign_id, tiktok_username, created_at)
  SELECT utu.user_id, NEW.id, utu.tiktok_username, NOW()
  FROM public.user_tiktok_usernames utu
  ON CONFLICT (employee_id, campaign_id, tiktok_username) DO NOTHING;

  -- Populate Instagram participants
  INSERT INTO public.employee_instagram_participants (employee_id, campaign_id, instagram_username, created_at)
  SELECT uiu.user_id, NEW.id, uiu.instagram_username, NOW()
  FROM public.user_instagram_usernames uiu
  ON CONFLICT (employee_id, campaign_id, instagram_username) DO NOTHING;

  RETURN NEW;
END;
$$;

-- =============================================================================
-- 15) RPC FUNCTIONS (Leaderboard, Campaign Series, etc.)
-- =============================================================================

-- Get user profile
DROP FUNCTION IF EXISTS public.get_user_profile();
CREATE OR REPLACE FUNCTION public.get_user_profile()
RETURNS public.users
LANGUAGE sql STABLE
AS $$
  SELECT * FROM public.users WHERE id = auth.uid();
$$;
GRANT EXECUTE ON FUNCTION public.get_user_profile() TO authenticated;

-- Leaderboard TikTok
DROP FUNCTION IF EXISTS public.leaderboard_tiktok(TEXT, DATE, DATE, INTEGER, UUID);
CREATE OR REPLACE FUNCTION public.leaderboard_tiktok(
  metric TEXT,
  start_date DATE,
  end_date DATE,
  top_n INTEGER DEFAULT 15,
  campaign UUID DEFAULT NULL
)
RETURNS TABLE(
  username TEXT,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  saves BIGINT,
  total BIGINT
)
LANGUAGE sql STABLE
AS $$
WITH base AS (
  SELECT LOWER(tp.username) AS username,
         COALESCE(SUM(tp.play_count),0)::bigint AS views,
         COALESCE(SUM(tp.digg_count),0)::bigint AS likes,
         COALESCE(SUM(tp.comment_count),0)::bigint AS comments,
         COALESCE(SUM(tp.share_count),0)::bigint AS shares,
         COALESCE(SUM(tp.save_count),0)::bigint AS saves,
         (COALESCE(SUM(tp.play_count),0)
        + COALESCE(SUM(tp.digg_count),0)
        + COALESCE(SUM(tp.comment_count),0)
        + COALESCE(SUM(tp.share_count),0)
        + COALESCE(SUM(tp.save_count),0))::bigint AS total
  FROM public.tiktok_posts_daily tp
  JOIN public.users u
    ON LOWER(u.tiktok_username) = LOWER(tp.username)
   AND u.role = 'umum'
  WHERE tp.post_date BETWEEN start_date AND end_date
  GROUP BY 1
), filtered AS (
  SELECT b.*
  FROM base b
  WHERE campaign IS NULL
     OR EXISTS (
       SELECT 1 FROM public.campaign_participants cp
       WHERE cp.campaign_id = campaign
         AND LOWER(cp.tiktok_username) = b.username
     )
)
SELECT *
FROM filtered
ORDER BY CASE
           WHEN metric = 'likes' THEN likes
           WHEN metric = 'comments' THEN comments
           WHEN metric = 'shares' THEN shares
           WHEN metric = 'saves' THEN saves
           WHEN metric = 'views' THEN views
           ELSE total
         END DESC NULLS LAST
LIMIT top_n;
$$;
GRANT EXECUTE ON FUNCTION public.leaderboard_tiktok(TEXT, DATE, DATE, INTEGER, UUID) TO authenticated;

-- Campaign Series
CREATE OR REPLACE FUNCTION public.campaign_series(
  campaign UUID,
  start_date DATE,
  end_date DATE,
  p_interval TEXT DEFAULT 'daily'
)
RETURNS TABLE(
  bucket_date DATE,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  saves BIGINT
)
LANGUAGE sql STABLE
AS $$
WITH usernames AS (
  SELECT LOWER(tiktok_username) AS username
  FROM public.campaign_participants
  WHERE campaign_id = campaign
), posts AS (
  SELECT p.post_date::date AS d,
         p.play_count::bigint AS views,
         p.digg_count::bigint AS likes,
         p.comment_count::bigint AS comments,
         p.share_count::bigint AS shares,
         p.save_count::bigint AS saves
  FROM public.tiktok_posts_daily p
  JOIN usernames u ON u.username = p.username
  WHERE p.post_date BETWEEN start_date AND end_date
)
SELECT
  CASE
    WHEN p_interval = 'weekly' THEN date_trunc('week', d)::date
    WHEN p_interval = 'monthly' THEN date_trunc('month', d)::date
    ELSE d
  END AS bucket_date,
  SUM(views) AS views,
  SUM(likes) AS likes,
  SUM(comments) AS comments,
  SUM(shares) AS shares,
  SUM(saves) AS saves
FROM posts
GROUP BY 1
ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION public.campaign_series(UUID, DATE, DATE, TEXT) TO authenticated;

-- Campaign Participant Totals
CREATE OR REPLACE FUNCTION public.campaign_participant_totals(
  campaign UUID,
  start_date DATE,
  end_date DATE
)
RETURNS TABLE(
  username TEXT,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  saves BIGINT
)
LANGUAGE sql STABLE
AS $$
SELECT p.username,
       SUM(p.play_count)::bigint AS views,
       SUM(p.digg_count)::bigint AS likes,
       SUM(p.comment_count)::bigint AS comments,
       SUM(p.share_count)::bigint AS shares,
       SUM(p.save_count)::bigint AS saves
FROM public.tiktok_posts_daily p
JOIN public.campaign_participants cp ON LOWER(cp.tiktok_username) = p.username
WHERE cp.campaign_id = campaign
  AND p.post_date BETWEEN start_date AND end_date
GROUP BY p.username
ORDER BY views DESC;
$$;
GRANT EXECUTE ON FUNCTION public.campaign_participant_totals(UUID, DATE, DATE) TO authenticated;

-- User Totals in Range
CREATE OR REPLACE FUNCTION public.user_totals_in_range(
  usernames TEXT[],
  start_date DATE,
  end_date DATE
)
RETURNS TABLE(
  username TEXT,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  saves BIGINT
)
LANGUAGE sql STABLE
AS $$
SELECT p.username,
       SUM(p.play_count)::bigint AS views,
       SUM(p.digg_count)::bigint AS likes,
       SUM(p.comment_count)::bigint AS comments,
       SUM(p.share_count)::bigint AS shares,
       SUM(p.save_count)::bigint AS saves
FROM public.tiktok_posts_daily p
WHERE p.username = ANY (usernames)
  AND p.post_date BETWEEN start_date AND end_date
GROUP BY p.username
ORDER BY views DESC;
$$;
GRANT EXECUTE ON FUNCTION public.user_totals_in_range(TEXT[], DATE, DATE) TO authenticated;

-- Refresh Employee Total Metrics (materialized view)
CREATE OR REPLACE FUNCTION public.refresh_employee_total_metrics()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.employee_total_metrics;
END;
$$;
GRANT EXECUTE ON FUNCTION public.refresh_employee_total_metrics() TO authenticated;

-- =============================================================================
-- 16) CREATE TRIGGERS (must be after all functions and tables)
-- =============================================================================

-- Auth user trigger (creates user profile on signup)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'on_auth_user_created') THEN
    DROP TRIGGER on_auth_user_created ON auth.users;
  END IF;
EXCEPTION WHEN undefined_table THEN
  -- auth.users might not exist in some environments
  NULL;
END$$;

DO $$
BEGIN
  CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();
EXCEPTION WHEN undefined_table THEN
  NULL;
WHEN duplicate_object THEN
  NULL;
END$$;

-- Instagram posts: snapshot history
DROP TRIGGER IF EXISTS trg_log_ig_post_snapshot ON public.instagram_posts_daily;
CREATE TRIGGER trg_log_ig_post_snapshot
  AFTER INSERT OR UPDATE ON public.instagram_posts_daily
  FOR EACH ROW EXECUTE FUNCTION public.fn_log_instagram_post_snapshot();

-- TikTok posts: snapshot history
DROP TRIGGER IF EXISTS trg_log_tt_post_snapshot ON public.tiktok_posts_daily;
CREATE TRIGGER trg_log_tt_post_snapshot
  AFTER INSERT OR UPDATE ON public.tiktok_posts_daily
  FOR EACH ROW EXECUTE FUNCTION public.fn_log_tiktok_post_snapshot();

-- Instagram: protect existing fields from NULL overwrite
DROP TRIGGER IF EXISTS trg_protect_ig_fields ON public.instagram_posts_daily;
CREATE TRIGGER trg_protect_ig_fields
  BEFORE UPDATE ON public.instagram_posts_daily
  FOR EACH ROW EXECUTE FUNCTION public.protect_instagram_existing_fields();

-- Instagram normalization triggers
DROP TRIGGER IF EXISTS trg_norm_ig_posts ON public.instagram_posts_daily;
CREATE TRIGGER trg_norm_ig_posts
  BEFORE INSERT OR UPDATE ON public.instagram_posts_daily
  FOR EACH ROW EXECUTE FUNCTION public.trg_norm_ig_posts_fn();

DROP TRIGGER IF EXISTS trg_norm_map ON public.user_instagram_usernames;
CREATE TRIGGER trg_norm_map
  BEFORE INSERT OR UPDATE ON public.user_instagram_usernames
  FOR EACH ROW EXECUTE FUNCTION public.trg_norm_map_fn();

DROP TRIGGER IF EXISTS trg_norm_camp_ig ON public.campaign_instagram_participants;
CREATE TRIGGER trg_norm_camp_ig
  BEFORE INSERT OR UPDATE ON public.campaign_instagram_participants
  FOR EACH ROW EXECUTE FUNCTION public.trg_norm_map_fn();

DROP TRIGGER IF EXISTS trg_norm_emp_ig ON public.employee_instagram_participants;
CREATE TRIGGER trg_norm_emp_ig
  BEFORE INSERT OR UPDATE ON public.employee_instagram_participants
  FOR EACH ROW EXECUTE FUNCTION public.trg_norm_map_fn();

DROP TRIGGER IF EXISTS trg_norm_users_ig ON public.users;
CREATE TRIGGER trg_norm_users_ig
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.trg_norm_users_ig_fn();

-- Auto-sync TikTok username triggers
DROP TRIGGER IF EXISTS trg_sync_tiktok_username_insert ON public.user_tiktok_usernames;
CREATE TRIGGER trg_sync_tiktok_username_insert
  AFTER INSERT ON public.user_tiktok_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_tiktok_username_insert();

DROP TRIGGER IF EXISTS trg_sync_tiktok_username_delete ON public.user_tiktok_usernames;
CREATE TRIGGER trg_sync_tiktok_username_delete
  AFTER DELETE ON public.user_tiktok_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_tiktok_username_delete();

DROP TRIGGER IF EXISTS trg_sync_tiktok_username_update ON public.user_tiktok_usernames;
CREATE TRIGGER trg_sync_tiktok_username_update
  AFTER UPDATE ON public.user_tiktok_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_tiktok_username_update();

-- Auto-sync Instagram username triggers
DROP TRIGGER IF EXISTS trg_sync_instagram_username_insert ON public.user_instagram_usernames;
CREATE TRIGGER trg_sync_instagram_username_insert
  AFTER INSERT ON public.user_instagram_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_instagram_username_insert();

DROP TRIGGER IF EXISTS trg_sync_instagram_username_delete ON public.user_instagram_usernames;
CREATE TRIGGER trg_sync_instagram_username_delete
  AFTER DELETE ON public.user_instagram_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_instagram_username_delete();

DROP TRIGGER IF EXISTS trg_sync_instagram_username_update ON public.user_instagram_usernames;
CREATE TRIGGER trg_sync_instagram_username_update
  AFTER UPDATE ON public.user_instagram_usernames
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_instagram_username_update();

-- Auto-populate campaign participants on new campaign
DROP TRIGGER IF EXISTS trg_sync_new_campaign_participants ON public.campaigns;
CREATE TRIGGER trg_sync_new_campaign_participants
  AFTER INSERT ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_new_campaign_participants();

-- Weekly historical updated_at trigger
DROP TRIGGER IF EXISTS weekly_historical_updated_at_trigger ON public.weekly_historical_data;
CREATE TRIGGER weekly_historical_updated_at_trigger
  BEFORE UPDATE ON public.weekly_historical_data
  FOR EACH ROW EXECUTE FUNCTION public.update_weekly_historical_updated_at();

-- Employee historical metrics updated_at trigger
DROP TRIGGER IF EXISTS trigger_update_employee_historical_metrics_timestamp ON public.employee_historical_metrics;
CREATE TRIGGER trigger_update_employee_historical_metrics_timestamp
  BEFORE UPDATE ON public.employee_historical_metrics
  FOR EACH ROW EXECUTE FUNCTION public.update_employee_historical_metrics_timestamp();

-- Refresh retry queue updated_at trigger
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.refresh_retry_queue'::regclass
      AND tgname = 'trg_refresh_retry_queue_updated_at'
  ) THEN
    CREATE TRIGGER trg_refresh_retry_queue_updated_at
      BEFORE UPDATE ON public.refresh_retry_queue
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_timestamp();
  END IF;
END $$;

-- =============================================================================
-- 17) GRANTS for trigger/RPC functions
-- =============================================================================

-- Auth trigger needs to insert into public.users
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT ALL ON public.users TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.gen_unique_username(TEXT) TO supabase_auth_admin;

-- Service role needs full access for API routes
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Authenticated users can read most tables
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

-- =============================================================================
-- 18) MATERIALIZED VIEW: Employee Total Metrics
-- =============================================================================

DROP MATERIALIZED VIEW IF EXISTS public.employee_total_metrics CASCADE;
CREATE MATERIALIZED VIEW public.employee_total_metrics AS
WITH tiktok_totals AS (
  SELECT
    etp.employee_id as user_id,
    SUM(COALESCE(tpd.play_count, 0)) as tiktok_views,
    SUM(COALESCE(tpd.digg_count, 0)) as tiktok_likes,
    SUM(COALESCE(tpd.comment_count, 0)) as tiktok_comments,
    SUM(COALESCE(tpd.share_count, 0)) as tiktok_shares,
    0 as tiktok_followers,
    MAX(tpd.created_at) as tiktok_last_updated
  FROM public.employee_participants etp
  JOIN public.tiktok_posts_daily tpd
    ON LOWER(etp.tiktok_username) = LOWER(tpd.username)
  GROUP BY etp.employee_id
),
instagram_totals AS (
  SELECT
    eip.employee_id as user_id,
    SUM(COALESCE(ipd.play_count, 0)) as instagram_views,
    SUM(COALESCE(ipd.like_count, 0)) as instagram_likes,
    SUM(COALESCE(ipd.comment_count, 0)) as instagram_comments,
    0 as instagram_shares,
    0 as instagram_followers,
    MAX(ipd.created_at) as instagram_last_updated
  FROM public.employee_instagram_participants eip
  JOIN public.instagram_posts_daily ipd
    ON LOWER(eip.instagram_username) = LOWER(ipd.username)
  GROUP BY eip.employee_id
),
employee_usernames AS (
  SELECT DISTINCT
    u.id as user_id,
    COALESCE(utu.tiktok_username, u.tiktok_username) as tiktok_username
  FROM public.users u
  LEFT JOIN public.user_tiktok_usernames utu ON u.id = utu.user_id
  WHERE u.role = 'karyawan'
),
employee_ig_usernames AS (
  SELECT DISTINCT
    u.id as user_id,
    COALESCE(uiu.instagram_username, u.instagram_username) as instagram_username
  FROM public.users u
  LEFT JOIN public.user_instagram_usernames uiu ON u.id = uiu.user_id
  WHERE u.role = 'karyawan'
)
SELECT
  u.id as employee_id,
  u.full_name,
  u.username,
  u.email,
  u.profile_picture_url,
  COALESCE(tt.tiktok_views, 0) as total_tiktok_views,
  COALESCE(tt.tiktok_likes, 0) as total_tiktok_likes,
  COALESCE(tt.tiktok_comments, 0) as total_tiktok_comments,
  COALESCE(tt.tiktok_shares, 0) as total_tiktok_shares,
  COALESCE(tt.tiktok_followers, 0) as total_tiktok_followers,
  COALESCE(it.instagram_views, 0) as total_instagram_views,
  COALESCE(it.instagram_likes, 0) as total_instagram_likes,
  COALESCE(it.instagram_comments, 0) as total_instagram_comments,
  COALESCE(it.instagram_shares, 0) as total_instagram_shares,
  COALESCE(it.instagram_followers, 0) as total_instagram_followers,
  COALESCE(tt.tiktok_views, 0) + COALESCE(it.instagram_views, 0) as total_views,
  COALESCE(tt.tiktok_likes, 0) + COALESCE(it.instagram_likes, 0) as total_likes,
  COALESCE(tt.tiktok_comments, 0) + COALESCE(it.instagram_comments, 0) as total_comments,
  COALESCE(tt.tiktok_shares, 0) + COALESCE(it.instagram_shares, 0) as total_shares,
  (SELECT array_agg(DISTINCT tiktok_username) FROM employee_usernames eu WHERE eu.user_id = u.id) as tiktok_usernames,
  (SELECT array_agg(DISTINCT instagram_username) FROM employee_ig_usernames eiu WHERE eiu.user_id = u.id) as instagram_usernames,
  tt.tiktok_last_updated,
  it.instagram_last_updated,
  GREATEST(tt.tiktok_last_updated, it.instagram_last_updated) as last_updated
FROM public.users u
LEFT JOIN tiktok_totals tt ON u.id = tt.user_id
LEFT JOIN instagram_totals it ON u.id = it.user_id
WHERE u.role = 'karyawan';

CREATE UNIQUE INDEX IF NOT EXISTS idx_employee_total_metrics_employee_id
  ON public.employee_total_metrics(employee_id);

GRANT SELECT ON public.employee_total_metrics TO authenticated;

-- =============================================================================
-- 19) SUPABASE STORAGE (avatars bucket)
-- =============================================================================

-- Auto-create avatars bucket if it doesn't exist
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  -- Upload policy
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='Users can upload own profile pictures'
  ) THEN
    CREATE POLICY "Users can upload own profile pictures" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = 'profile-pictures');
  END IF;

  -- View policy
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='Anyone can view avatars'
  ) THEN
    CREATE POLICY "Anyone can view avatars" ON storage.objects FOR SELECT TO public
      USING (bucket_id = 'avatars');
  END IF;

  -- Update policy
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='Users can update own profile pictures'
  ) THEN
    CREATE POLICY "Users can update own profile pictures" ON storage.objects FOR UPDATE TO authenticated
      USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = 'profile-pictures')
      WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = 'profile-pictures');
  END IF;

  -- Delete policy
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='Users can delete own profile pictures'
  ) THEN
    CREATE POLICY "Users can delete own profile pictures" ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = 'profile-pictures');
  END IF;
EXCEPTION WHEN undefined_table THEN
  -- storage.objects might not exist if Supabase storage isn't set up yet
  RAISE NOTICE 'storage.objects not found - skipping storage policies. Create avatars bucket manually.';
END$$;

-- =============================================================================
-- DONE! Database is fully set up.
-- =============================================================================

-- Verification query (optional - run to confirm everything is created)
SELECT 'TABLES' as type, tablename as name
FROM pg_tables WHERE schemaname = 'public'
ORDER BY tablename;
