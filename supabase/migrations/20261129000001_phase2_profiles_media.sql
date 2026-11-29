-- Phase 2 Migration: Profiles, Curated Interests/Prompts/Languages, Private Photo Storage, and Multi-University Visibility
-- Security & Privacy Rules:
-- 1. Zero same-college_id RLS silos: verified students can view verified complete profiles across all active universities.
-- 2. Private discovery preferences (show_me, university_scope, city_scope) are strictly owner-only so strangers cannot infer sexual orientation.
-- 3. profile-photos storage bucket is strictly PRIVATE (public = false) with zero direct cross-user object reads.
-- 4. No GPS coordinates stored anywhere (coarse city + optional city_area only).

-- 1. Curated reference tables (admin-managed, config over code)
create table public.interests (
  id text primary key check (id ~ '^[a-z0-9_]+$'),
  label text not null,
  category text not null,
  is_active boolean not null default true,
  sort_order smallint not null default 0
);

alter table public.interests enable row level security;
alter table public.interests force row level security;
revoke all on table public.interests from public, anon, authenticated;
grant select on table public.interests to authenticated;

create policy "interests_select_active"
  on public.interests
  for select
  to authenticated
  using (is_active = true);

create table public.prompts (
  id text primary key check (id ~ '^[a-z0-9_]+$'),
  question text not null,
  is_active boolean not null default true,
  sort_order smallint not null default 0
);

alter table public.prompts enable row level security;
alter table public.prompts force row level security;
revoke all on table public.prompts from public, anon, authenticated;
grant select on table public.prompts to authenticated;

create policy "prompts_select_active"
  on public.prompts
  for select
  to authenticated
  using (is_active = true);

create table public.languages (
  code text primary key check (code ~ '^[a-z]{2,3}$'),
  label text not null,
  is_active boolean not null default true,
  sort_order smallint not null default 0
);

alter table public.languages enable row level security;
alter table public.languages force row level security;
revoke all on table public.languages from public, anon, authenticated;
grant select on table public.languages to authenticated;

create policy "languages_select_active"
  on public.languages
  for select
  to authenticated
  using (is_active = true);

-- 2. Display profiles (multi-university visibility for verified users; writes via Edge Function only)
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  college_id uuid not null references public.colleges(id),
  display_name text not null check (char_length(trim(display_name)) between 2 and 40),
  graduation_year smallint not null check (graduation_year between 2020 and 2035),
  branch text check (branch is null or char_length(trim(branch)) <= 80),
  intents text[] not null check (
    cardinality(intents) >= 1
    and intents <@ array['relationship', 'dating', 'friends_first', 'study_buddy']::text[]
  ),
  languages text[] not null default array['en'] check (cardinality(languages) between 1 and 8),
  gender text check (gender is null or gender in ('man', 'woman', 'non_binary', 'prefer_not_to_say')),
  pronouns text check (pronouns is null or char_length(trim(pronouns)) <= 30),
  city text not null check (char_length(trim(city)) between 2 and 60),
  city_area text check (city_area is null or char_length(trim(city_area)) <= 60),
  is_complete boolean not null default false,
  is_paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_discovery_idx on public.profiles (is_complete, is_paused, college_id, city);

alter table public.profiles enable row level security;
alter table public.profiles force row level security;
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;

-- Helper function for RLS policies without exposing private public.accounts columns cross-user.
-- Hardened per security gate: pins search_path, requires auth.uid(), and revokes execute from public/anon.
create or replace function public.is_verified_account(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.accounts a
      where a.id = target_user_id
        and a.is_verified = true
        and a.status = 'verified'
    );
$$;

revoke all on function public.is_verified_account(uuid) from public, anon;
grant execute on function public.is_verified_account(uuid) to authenticated, service_role;

-- Multi-university visibility: verified users can read their own profile OR any verified, complete, unpaused profile across ANY approved university.
create policy "profiles_select_own_or_verified_multi_campus"
  on public.profiles
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or (
      is_complete = true
      and is_paused = false
      and public.is_verified_account(profiles.user_id)
      and public.is_verified_account(auth.uid())
    )
  );

-- 3. Segregated discovery preferences (strictly owner-only so show_me cannot be scraped by others)
create table public.discovery_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  show_me text check (show_me is null or show_me in ('men', 'women', 'everyone')),
  university_scope text not null default 'all_universities' check (
    university_scope in ('all_universities', 'my_university_only')
  ),
  city_scope text not null default 'same_city' check (
    city_scope in ('same_city', 'all_cities')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.discovery_preferences enable row level security;
alter table public.discovery_preferences force row level security;
revoke all on table public.discovery_preferences from public, anon, authenticated;
grant select on table public.discovery_preferences to authenticated;

create policy "discovery_preferences_select_own"
  on public.discovery_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 4. Profile interests (5 to 8 curated interests enforced by profile-upsert)
create table public.profile_interests (
  user_id uuid not null references auth.users(id) on delete cascade,
  interest_id text not null references public.interests(id),
  created_at timestamptz not null default now(),
  primary key (user_id, interest_id)
);

alter table public.profile_interests enable row level security;
alter table public.profile_interests force row level security;
revoke all on table public.profile_interests from public, anon, authenticated;
grant select on table public.profile_interests to authenticated;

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
        and public.is_verified_account(p.user_id)
        and public.is_verified_account(auth.uid())
    )
  );

-- 5. Profile prompt answers (3 curated prompts per profile)
create table public.profile_prompts (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt_id text not null references public.prompts(id),
  position smallint not null check (position between 1 and 3),
  answer text not null check (char_length(trim(answer)) between 2 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, position),
  unique (user_id, prompt_id)
);

alter table public.profile_prompts enable row level security;
alter table public.profile_prompts force row level security;
revoke all on table public.profile_prompts from public, anon, authenticated;
grant select on table public.profile_prompts to authenticated;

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
        and public.is_verified_account(p.user_id)
        and public.is_verified_account(auth.uid())
    )
  );

-- 6. Profile photos metadata (private bucket objects; served ONLY via short-lived signed URLs from Edge Function)
create table public.profile_photos (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  position smallint not null check (position between 1 and 6),
  storage_path text not null unique check (storage_path ~ '^[0-9a-f-]+/[0-9a-f-]+\.(jpg|png|webp)$'),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer not null check (byte_size > 0 and byte_size <= 5242880),
  exif_stripped boolean not null check (exif_stripped = true),
  moderation_status text not null check (moderation_status in ('approved', 'rejected', 'pending_review')),
  face_count smallint not null check (face_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, position)
);

alter table public.profile_photos enable row level security;
alter table public.profile_photos force row level security;
revoke all on table public.profile_photos from public, anon, authenticated;
grant select on table public.profile_photos to authenticated;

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
          and public.is_verified_account(p.user_id)
          and public.is_verified_account(auth.uid())
      )
    )
  );

-- 7. Strictly PRIVATE storage bucket for profile photos (no public access; signed URLs issued server-side only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-photos',
  'profile-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
