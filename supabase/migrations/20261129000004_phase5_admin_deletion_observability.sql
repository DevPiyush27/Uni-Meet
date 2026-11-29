-- Phase 5 Migration: Admin RBAC + 2FA Gates, Safety Ban Ledger,
-- Full Account Deletion (F-22), and Aggregate Observability Rollups.

-- 1. Admin & Moderator Roles (writes strictly server-only; owner can inspect own active role)
create table public.admin_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('moderator', 'admin')),
  is_active boolean not null default true,
  granted_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.admin_roles enable row level security;
alter table public.admin_roles force row level security;
revoke all on table public.admin_roles from public, anon, authenticated;
grant select on table public.admin_roles to authenticated;

create policy "admin_roles_select_own"
  on public.admin_roles
  for select
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.is_active_admin_or_mod(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.admin_roles ar
      where ar.user_id = target_user_id
        and ar.is_active = true
        and ar.role in ('moderator', 'admin')
    );
$$;

revoke all on function public.is_active_admin_or_mod(uuid) from public, anon;
grant execute on function public.is_active_admin_or_mod(uuid) to authenticated, service_role;

-- 2. Safety Ban Ledger (retains strictly hashed identifier + reason code if a banned user deletes their account;
--    zero raw emails, names, photos, or messages retained; server-only table)
create table public.safety_ban_ledger (
  id uuid primary key default extensions.gen_random_uuid(),
  email_hash text not null unique,
  reason_code text not null,
  created_at timestamptz not null default now()
);

alter table public.safety_ban_ledger enable row level security;
alter table public.safety_ban_ledger force row level security;
revoke all on table public.safety_ban_ledger from public, anon, authenticated;

-- 3. Account Deletion Requests (F-22 in-app + web deletion tracking; detached from auth.users on hard delete)
create table public.account_deletion_requests (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid,
  email_hash text not null,
  source text not null check (source in ('in_app', 'web_portal', 'admin_compliance')),
  reason text check (reason is null or char_length(trim(reason)) <= 300),
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  deleted_storage_objects integer not null default 0,
  idempotency_key text not null,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (email_hash, idempotency_key)
);

create index account_deletion_requests_hash_idx on public.account_deletion_requests (email_hash, requested_at desc);

alter table public.account_deletion_requests enable row level security;
alter table public.account_deletion_requests force row level security;
revoke all on table public.account_deletion_requests from public, anon, authenticated;
grant select on table public.account_deletion_requests to authenticated;

create policy "account_deletion_requests_select_own"
  on public.account_deletion_requests
  for select
  to authenticated
  using (auth.uid() is not null and auth.uid() = user_id);

-- 4. Aggregate Observability Rollups (server-only counters; zero PII)
create table public.telemetry_rollups (
  metric_date date not null,
  metric_key text not null check (metric_key ~ '^[a-z0-9_]+$'),
  metric_value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (metric_date, metric_key)
);

alter table public.telemetry_rollups enable row level security;
alter table public.telemetry_rollups force row level security;
revoke all on table public.telemetry_rollups from public, anon, authenticated;

create or replace function public.increment_telemetry_rollup(
  p_metric_date date,
  p_metric_key text,
  p_delta bigint default 1
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.telemetry_rollups (metric_date, metric_key, metric_value, updated_at)
  values (p_metric_date, p_metric_key, greatest(0, p_delta), now())
  on conflict (metric_date, metric_key)
  do update set
    metric_value = greatest(0, public.telemetry_rollups.metric_value + p_delta),
    updated_at = now();
end;
$$;

revoke all on function public.increment_telemetry_rollup(date, text, bigint) from public, anon, authenticated;
grant execute on function public.increment_telemetry_rollup(date, text, bigint) to service_role;
