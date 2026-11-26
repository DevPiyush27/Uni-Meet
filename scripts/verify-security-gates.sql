-- Phase 0 Security Gate Assertions
-- Fails (RAISE EXCEPTION) if any table in public lacks RLS, if any storage bucket is public,
-- if any non-exempt policy uses USING (true), or if SECURITY DEFINER functions lack hardened grants/search_path.

do $$
declare
  missing_rls text;
  public_buckets text;
  unsafe_definer text;
  true_policies text;
begin
  -- Gate 1: Every table in public must have Row Level Security enabled
  select string_agg(c.relname, ', ' order by c.relname)
  into missing_rls
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and not c.relrowsecurity;

  if missing_rls is not null then
    raise exception 'SECURITY GATE FAILED: Tables in public schema missing RLS: %', missing_rls;
  end if;

  -- Gate 2: Every storage bucket must be private (public = false)
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    select string_agg(id, ', ' order by id)
    into public_buckets
    from storage.buckets
    where public = true;

    if public_buckets is not null then
      raise exception 'SECURITY GATE FAILED: Public storage buckets detected: %', public_buckets;
    end if;
  end if;

  -- Gate 3: No public policy may use USING (true)
  select string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname)
  into true_policies
  from pg_policies
  where schemaname = 'public'
    and (qual = 'true' or with_check = 'true');

  if true_policies is not null then
    raise exception 'SECURITY GATE FAILED: Permissive (true) RLS policy detected: %', true_policies;
  end if;

  -- Gate 4: Every SECURITY DEFINER function in public must set search_path and revoke from public/anon
  select string_agg(p.proname, ', ' order by p.proname)
  into unsafe_definer
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef = true
    and (
      p.proconfig is null
      or not exists (
        select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'
      )
      or has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('public', p.oid, 'EXECUTE')
    );

  if unsafe_definer is not null then
    raise exception 'SECURITY GATE FAILED: Hardening missing on SECURITY DEFINER functions: %', unsafe_definer;
  end if;
end $$;
