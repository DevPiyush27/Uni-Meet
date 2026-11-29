-- Phase 4 Migration: Real-time 1:1 Match Chat, Reporting/Blocking Safety Workflows,
-- Automated Strike Ladder + Appeals, and Privacy-Safe Notifications & Preferences.

-- 1. Real-time 1:1 Match Messages (only active, verified, non-blocked, non-stealthed match participants)
create table public.messages (
  id uuid primary key default extensions.gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) >= 1 and char_length(body) <= 2000),
  idempotency_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  unique (sender_id, idempotency_key)
);

create index messages_match_time_idx on public.messages (match_id, created_at desc);
create index messages_unread_idx on public.messages (recipient_id, match_id) where read_at is null;

alter table public.messages enable row level security;
alter table public.messages force row level security;
revoke all on table public.messages from public, anon, authenticated;
grant select on table public.messages to authenticated;

create policy "messages_select_active_match_participant"
  on public.messages
  for select
  to authenticated
  using (
    (auth.uid() = sender_id or auth.uid() = recipient_id)
    and exists (
      select 1
      from public.matches m
      where m.id = messages.match_id
        and m.status = 'active'
        and (
          (m.user_low = messages.sender_id and m.user_high = messages.recipient_id)
          or (m.user_low = messages.recipient_id and m.user_high = messages.sender_id)
        )
    )
    and public.can_interact(
      auth.uid(),
      case when auth.uid() = sender_id then recipient_id else sender_id end
    )
  );

-- 2. Safety Reports (strictly reporter-only SELECT; reported user NEVER sees who reported them)
create table public.reports (
  id uuid primary key default extensions.gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid not null references auth.users(id) on delete cascade,
  context_type text not null check (context_type in ('drop', 'profile', 'match', 'chat')),
  match_id uuid references public.matches(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  category text not null check (
    category in (
      'fake_profile',
      'underage',
      'harassment',
      'nudity',
      'ncii',
      'scam',
      'hate',
      'safety_threat',
      'other'
    )
  ),
  details text check (details is null or char_length(trim(details)) <= 1000),
  priority smallint not null default 3 check (priority between 1 and 3),
  status text not null default 'open' check (status in ('open', 'in_review', 'actioned', 'dismissed')),
  auto_escalated boolean not null default false,
  evidence_flagged boolean not null default false,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (reporter_id <> reported_user_id),
  unique (reporter_id, idempotency_key)
);

create index reports_target_time_idx on public.reports (reported_user_id, created_at desc);
create index reports_queue_idx on public.reports (status, priority, created_at asc);

alter table public.reports enable row level security;
alter table public.reports force row level security;
revoke all on table public.reports from public, anon, authenticated;
grant select on table public.reports to authenticated;

create policy "reports_select_own_reporter_only"
  on public.reports
  for select
  to authenticated
  using (auth.uid() = reporter_id);

-- 3. Safety Strikes & Single Appeal Record (owner sees own action + reason code + appeal state; writes server-only)
create table public.safety_strikes (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid references public.reports(id) on delete set null,
  action text not null check (action in ('warning', 'temp_suspension', 'permanent_ban')),
  reason_code text not null,
  expires_at timestamptz,
  appeal_status text not null default 'none' check (
    appeal_status in ('none', 'submitted', 'upheld', 'overturned')
  ),
  appeal_reason text check (appeal_reason is null or char_length(trim(appeal_reason)) <= 500),
  appealed_at timestamptz,
  issued_by text not null,
  created_at timestamptz not null default now()
);

create index safety_strikes_user_idx on public.safety_strikes (user_id, created_at desc);

alter table public.safety_strikes enable row level security;
alter table public.safety_strikes force row level security;
revoke all on table public.safety_strikes from public, anon, authenticated;
grant select on table public.safety_strikes to authenticated;

create policy "safety_strikes_select_own"
  on public.safety_strikes
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 4. Notification Preferences (owner-only SELECT; writes via Edge Function)
create table public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  match_alerts boolean not null default true,
  message_alerts boolean not null default true,
  drop_alerts boolean not null default true,
  safety_alerts boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;
alter table public.notification_preferences force row level security;
revoke all on table public.notification_preferences from public, anon, authenticated;
grant select on table public.notification_preferences to authenticated;

create policy "notification_preferences_select_own"
  on public.notification_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 5. Device Push Tokens (strictly server-only; deleted cleanly on opt-out or account deletion)
create table public.push_tokens (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null check (char_length(trim(device_id)) between 4 and 128),
  token text not null check (char_length(token) between 12 and 255),
  platform text not null check (platform in ('ios', 'android', 'web')),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (user_id, device_id)
);

create index push_tokens_user_active_idx on public.push_tokens (user_id, is_active);

alter table public.push_tokens enable row level security;
alter table public.push_tokens force row level security;
revoke all on table public.push_tokens from public, anon, authenticated;

-- 6. Privacy-Safe In-App Notifications (never stores raw message text; actor visibility gated by can_interact)
create table public.notifications (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('new_match', 'new_message', 'weekly_drop', 'safety_update')),
  actor_user_id uuid references auth.users(id) on delete set null,
  match_id uuid references public.matches(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  body text not null check (char_length(trim(body)) between 1 and 240),
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_unread_idx on public.notifications (user_id, is_read, created_at desc);

alter table public.notifications enable row level security;
alter table public.notifications force row level security;
revoke all on table public.notifications from public, anon, authenticated;
grant select on table public.notifications to authenticated;

create policy "notifications_select_own_safe"
  on public.notifications
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and (
      actor_user_id is null
      or public.can_interact(auth.uid(), actor_user_id)
    )
  );

-- 7. Authorize Realtime Postgres Changes only on messages and notifications (governed by RLS)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
    ) then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
end $$;
