-- ============================================================================
-- 20261201010000_fix_security_definer_is_service_role.sql
-- Fixes critical SECURITY DEFINER bug where `current_user` evaluated to the
-- function owner ('postgres') instead of the caller ('authenticated'/'anon').
--
-- 1. Make public.is_service_role() SECURITY INVOKER so `current_user` reflects
--    the actual calling role (`authenticated`, `anon`, `service_role`, `postgres`).
-- 2. Update public.can_write_operations() and public.can_write_finance() to
--    delegate service-role detection to public.is_service_role().
-- ============================================================================

begin;

create or replace function public.is_service_role()
returns boolean
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  return current_user in ('service_role', 'postgres', 'supabase_admin')
    or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or coalesce(auth.jwt()->>'role', '') = 'service_role';
end;
$$;

create or replace function public.can_write_operations()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_allowed boolean := false;
begin
  if public.is_service_role() then
    return true;
  end if;

  if auth.uid() is null then
    return false;
  end if;

  select exists (
    select 1
    from public.user_profiles up
    where up.id = auth.uid()
      and (
        up.is_superadmin = true
        or up.role in ('admin', 'operations')
        or 'admin' = any(up.roles)
        or 'operations' = any(up.roles)
      )
      and up.is_active = true
      and up.is_permanently_deleted = false
  ) into v_allowed;

  return coalesce(v_allowed, false);
end;
$$;

create or replace function public.can_write_finance()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_allowed boolean := false;
begin
  if public.is_service_role() then
    return true;
  end if;

  if auth.uid() is null then
    return false;
  end if;

  select exists (
    select 1
    from public.user_profiles up
    where up.id = auth.uid()
      and (
        up.is_superadmin = true
        or up.role in ('admin', 'finance')
        or 'admin' = any(up.roles)
        or 'finance' = any(up.roles)
      )
      and up.is_active = true
      and up.is_permanently_deleted = false
  ) into v_allowed;

  return coalesce(v_allowed, false);
end;
$$;

commit;
