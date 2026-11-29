-- Phase 3 Migration: Weekly Drop, Likes with Comments, Atomic Matches, Multi-University Secret Crush (F-15),
-- plus P1 hooks for Blocks and Stealth Mode enforced across all discovery/profile queries.

-- 1. Blocks table (Phase 3/4 hook; bidirectional block check enforced everywhere)
create table public.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  reason text,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index blocks_blocked_idx on public.blocks (blocked_id, blocker_id);

alter table public.blocks enable row level security;
alter table public.blocks force row level security;
revoke all on table public.blocks from public, anon, authenticated;
grant select on table public.blocks to authenticated;

-- Blocker sees only their own block list; blocked user cannot query who blocked them.
create policy "blocks_select_own_blocker"
  on public.blocks
  for select
  to authenticated
  using (auth.uid() = blocker_id);

-- 2. Stealth rules table (P1 UI deferred; hook enforced inside matching & profile visibility)
create table public.stealth_rules (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_enabled boolean not null default false,
  hidden_user_ids uuid[] not null default array[]::uuid[],
  hidden_college_ids uuid[] not null default array[]::uuid[],
  hidden_grad_years smallint[] not null default array[]::smallint[],
  hidden_branches text[] not null default array[]::text[],
  updated_at timestamptz not null default now()
);

alter table public.stealth_rules enable row level security;
alter table public.stealth_rules force row level security;
revoke all on table public.stealth_rules from public, anon, authenticated;
grant select on table public.stealth_rules to authenticated;

create policy "stealth_rules_select_own"
  on public.stealth_rules
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 3. Hardened interaction gate helper (verified + not blocked + not stealthed in either direction)
create or replace function public.can_interact(viewer_id uuid, target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select auth.uid() is not null
    and viewer_id is not null
    and target_id is not null
    and viewer_id <> target_id
    and public.is_verified_account(viewer_id)
    and public.is_verified_account(target_id)
    and not exists (
      select 1
      from public.blocks b
      where (b.blocker_id = viewer_id and b.blocked_id = target_id)
         or (b.blocker_id = target_id and b.blocked_id = viewer_id)
    )
    and not exists (
      select 1
      from public.stealth_rules sr
      join public.profiles p_other on p_other.user_id = case when sr.user_id = viewer_id then target_id else viewer_id end
      where sr.is_enabled = true
        and sr.user_id in (viewer_id, target_id)
        and (
          p_other.user_id = any(sr.hidden_user_ids)
          or p_other.college_id = any(sr.hidden_college_ids)
          or p_other.graduation_year = any(sr.hidden_grad_years)
          or (p_other.branch is not null and lower(trim(p_other.branch)) = any(sr.hidden_branches))
        )
    );
$$;

revoke all on function public.can_interact(uuid, uuid) from public, anon;
grant execute on function public.can_interact(uuid, uuid) to authenticated, service_role;

-- Update Phase 2 profile/media RLS policies to honor blocks and stealth hooks automatically.
drop policy if exists "profiles_select_own_or_verified_multi_campus" on public.profiles;
create policy "profiles_select_own_or_verified_multi_campus"
  on public.profiles
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or (
      is_complete = true
      and is_paused = false
      and public.can_interact(auth.uid(), profiles.user_id)
    )
  );

drop policy if exists "profile_interests_select_visible" on public.profile_interests;
create policy "profile_interests_select_visible"
  on public.profile_interests
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.profiles p
      where p.user_id = profile_interests.user_id
        and p.is_complete = true
        and p.is_paused = false
        and public.can_interact(auth.uid(), p.user_id)
    )
  );

drop policy if exists "profile_prompts_select_visible" on public.profile_prompts;
create policy "profile_prompts_select_visible"
  on public.profile_prompts
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.profiles p
      where p.user_id = profile_prompts.user_id
        and p.is_complete = true
        and p.is_paused = false
        and public.can_interact(auth.uid(), p.user_id)
    )
  );

drop policy if exists "profile_photos_select_visible" on public.profile_photos;
create policy "profile_photos_select_visible"
  on public.profile_photos
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or (
      moderation_status = 'approved'
      and exists (
        select 1 from public.profiles p
        where p.user_id = profile_photos.user_id
          and p.is_complete = true
          and p.is_paused = false
          and public.can_interact(auth.uid(), p.user_id)
      )
    )
  );

-- 4. Weekly Drop batches & items (F-11)
create table public.weekly_drops (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_key text not null check (week_key ~ '^\d{4}-W\d{2}$'),
  drop_size smallint not null default 0 check (drop_size >= 0 and drop_size <= 20),
  created_at timestamptz not null default now(),
  unique (user_id, week_key)
);

alter table public.weekly_drops enable row level security;
alter table public.weekly_drops force row level security;
revoke all on table public.weekly_drops from public, anon, authenticated;
grant select on table public.weekly_drops to authenticated;

create policy "weekly_drops_select_own"
  on public.weekly_drops
  for select
  to authenticated
  using (auth.uid() = user_id);

create table public.drop_items (
  id uuid primary key default extensions.gen_random_uuid(),
  drop_id uuid not null references public.weekly_drops(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  candidate_id uuid not null references auth.users(id) on delete cascade,
  week_key text not null check (week_key ~ '^\d{4}-W\d{2}$'),
  rank_order smallint not null check (rank_order >= 1 and rank_order <= 20),
  match_reasons jsonb not null default '{}'::jsonb,
  decision text not null default 'pending' check (decision in ('pending', 'liked', 'passed')),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (viewer_id, candidate_id),
  check (viewer_id <> candidate_id)
);

create index drop_items_viewer_week_idx on public.drop_items (viewer_id, week_key, rank_order);
create index drop_items_candidate_week_idx on public.drop_items (candidate_id, week_key);

alter table public.drop_items enable row level security;
alter table public.drop_items force row level security;
revoke all on table public.drop_items from public, anon, authenticated;
grant select on table public.drop_items to authenticated;

create policy "drop_items_select_own"
  on public.drop_items
  for select
  to authenticated
  using (auth.uid() = viewer_id and public.can_interact(auth.uid(), candidate_id));

-- Aggregate-only batch run log (server-only; never stores who saw whom)
create table public.drop_runs (
  id uuid primary key default extensions.gen_random_uuid(),
  week_key text not null unique check (week_key ~ '^\d{4}-W\d{2}$'),
  users_processed integer not null default 0,
  items_generated integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.drop_runs enable row level security;
alter table public.drop_runs force row level security;
revoke all on table public.drop_runs from public, anon, authenticated;

-- 5. Likes with optional comment on photo/prompt (F-13)
create table public.likes (
  id uuid primary key default extensions.gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  target_type text not null check (target_type in ('photo', 'prompt')),
  target_photo_id uuid references public.profile_photos(id) on delete set null,
  target_prompt_id text references public.prompts(id) on delete set null,
  comment text check (comment is null or char_length(trim(comment)) <= 300),
  status text not null default 'active' check (status in ('active', 'withdrawn', 'matched')),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sender_id, recipient_id),
  unique (sender_id, idempotency_key),
  check (sender_id <> recipient_id)
);

create index likes_recipient_idx on public.likes (recipient_id, status);

alter table public.likes enable row level security;
alter table public.likes force row level security;
revoke all on table public.likes from public, anon, authenticated;
grant select on table public.likes to authenticated;

create policy "likes_select_own_or_received_active"
  on public.likes
  for select
  to authenticated
  using (
    auth.uid() = sender_id
    or (
      auth.uid() = recipient_id
      and status in ('active', 'matched')
      and public.can_interact(auth.uid(), sender_id)
    )
  );

-- 6. Secret Crushes (F-15 multi-university; strictly sender-only SELECT so recipients NEVER see non-mutual crushes)
create table public.crushes (
  id uuid primary key default extensions.gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  week_key text not null check (week_key ~ '^\d{4}-W\d{2}$'),
  status text not null default 'active' check (status in ('active', 'withdrawn', 'matched')),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sender_id, recipient_id),
  unique (sender_id, idempotency_key),
  check (sender_id <> recipient_id)
);

create index crushes_sender_week_idx on public.crushes (sender_id, week_key);
create index crushes_recipient_idx on public.crushes (recipient_id, status);

alter table public.crushes enable row level security;
alter table public.crushes force row level security;
revoke all on table public.crushes from public, anon, authenticated;
grant select on table public.crushes to authenticated;

-- CRITICAL: Only sender can ever read their own crushes. Recipients cannot query incoming crushes.
create policy "crushes_select_sender_only"
  on public.crushes
  for select
  to authenticated
  using (auth.uid() = sender_id);

-- 7. Atomic Mutual Matches (F-14)
create table public.matches (
  id uuid primary key default extensions.gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  origin text not null check (origin in ('like', 'secret_crush')),
  status text not null default 'active' check (status in ('active', 'unmatched')),
  unmatched_by uuid references auth.users(id) on delete set null,
  unmatched_at timestamptz,
  created_at timestamptz not null default now(),
  check (user_low < user_high),
  unique (user_low, user_high)
);

create index matches_users_idx on public.matches (user_low, user_high, status);

alter table public.matches enable row level security;
alter table public.matches force row level security;
revoke all on table public.matches from public, anon, authenticated;
grant select on table public.matches to authenticated;

create policy "matches_select_participant"
  on public.matches
  for select
  to authenticated
  using (
    (auth.uid() = user_low or auth.uid() = user_high)
    and public.can_interact(
      auth.uid(),
      case when auth.uid() = user_low then user_high else user_low end
    )
  );

-- 8. Atomic match-creation helper (called by service_role Edge Functions only; search_path pinned)
create or replace function public.create_match_atomic(
  p_user_a uuid,
  p_user_b uuid,
  p_origin text
)
returns table (match_id uuid, created_now boolean)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_low uuid := least(p_user_a, p_user_b);
  v_high uuid := greatest(p_user_a, p_user_b);
  v_id uuid;
  v_inserted boolean := false;
begin
  if p_user_a = p_user_b then
    raise exception 'Cannot match user with themselves';
  end if;

  insert into public.matches (user_low, user_high, origin, status)
  values (v_low, v_high, p_origin, 'active')
  on conflict (user_low, user_high) do nothing
  returning id into v_id;

  if v_id is not null then
    v_inserted := true;
  else
    select id into v_id
    from public.matches
    where user_low = v_low and user_high = v_high;
  end if;

  return query select v_id, v_inserted;
end;
$$;

revoke all on function public.create_match_atomic(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_match_atomic(uuid, uuid, text) to service_role;
