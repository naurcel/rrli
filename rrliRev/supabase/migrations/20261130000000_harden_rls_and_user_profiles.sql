-- ============================================================================
-- 20261130000000_harden_rls_and_user_profiles.sql
-- Production Security Hardening:
--   1. Revoke anonymous (anon) access across all public tables, sequences, and functions.
--   2. Restrict user_profiles SELECT/UPDATE to own active row + column-level grants.
--   3. Prevent self-escalation of role, roles, is_superadmin, is_active, permissions,
--      and auth-recovery fields via RLS policies + BEFORE UPDATE trigger.
--   4. Restrict audit_logs SELECT to Admin/Superadmin/service_role and writes to service_role.
--   5. Ensure all operational table SELECT policies require an active authenticated user.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Non-recursive SECURITY DEFINER helper functions
-- ----------------------------------------------------------------------------
create or replace function public.is_service_role()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return current_user in ('service_role', 'postgres', 'supabase_admin')
    or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or coalesce(auth.jwt()->>'role', '') = 'service_role';
end;
$$;

create or replace function public.is_active_routex_user()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_active boolean := false;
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
      and up.is_active = true
      and up.is_permanently_deleted = false
  ) into v_active;

  return coalesce(v_active, false);
end;
$$;

create or replace function public.is_admin_or_superadmin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin boolean := false;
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
      and up.is_active = true
      and up.is_permanently_deleted = false
      and (
        up.is_superadmin = true
        or up.role = 'admin'
        or 'admin' = any(up.roles)
      )
  ) into v_admin;

  return coalesce(v_admin, false);
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Revoke anonymous (anon) privileges across public schema
-- ----------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon;

-- Ensure future objects created by postgres do not grant anon access
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

-- ----------------------------------------------------------------------------
-- 3. Harden public.user_profiles RLS, column grants, and privilege trigger
-- ----------------------------------------------------------------------------
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'user_profiles'
  loop
    execute format('drop policy if exists %I on public.user_profiles', pol.policyname);
  end loop;
end $$;

alter table public.user_profiles no force row level security;
alter table public.user_profiles enable row level security;

-- Column-level privileges: anon gets nothing; authenticated gets only safe non-secret columns
revoke all on table public.user_profiles from anon, authenticated;

grant select (
  id,
  email,
  username,
  normalized_username,
  full_name,
  role,
  roles,
  is_active,
  must_change_password,
  security_question,
  is_superadmin,
  designation,
  is_permanently_deleted,
  custom_grants,
  custom_restrictions,
  phone_number,
  avatar_url,
  created_at,
  updated_at
) on table public.user_profiles to authenticated;

grant update (
  full_name,
  phone_number,
  avatar_url,
  updated_at
) on table public.user_profiles to authenticated;

grant all on table public.user_profiles to service_role, postgres;

-- Non-recursive RLS policies on user_profiles (never query user_profiles inside its own policies)
create policy "user_profiles_select_self_or_service" on public.user_profiles
  for select
  to authenticated, service_role
  using (
    public.is_service_role()
    or (
      id = auth.uid()
      and is_active = true
      and is_permanently_deleted = false
    )
  );

create policy "user_profiles_insert_service_only" on public.user_profiles
  for insert
  to service_role
  with check (public.is_service_role());

create policy "user_profiles_update_self_safe_or_service" on public.user_profiles
  for update
  to authenticated, service_role
  using (
    public.is_service_role()
    or (
      id = auth.uid()
      and is_active = true
      and is_permanently_deleted = false
    )
  )
  with check (
    public.is_service_role()
    or (
      id = auth.uid()
      and is_active = true
      and is_permanently_deleted = false
    )
  );

create policy "user_profiles_delete_service_only" on public.user_profiles
  for delete
  to service_role
  using (public.is_service_role());

-- Defense-in-depth trigger: block any non-service_role modification of privileged or auth-secret columns
create or replace function public.protect_user_profiles_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_service_role() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.email is distinct from old.email
     or new.username is distinct from old.username
     or new.normalized_username is distinct from old.normalized_username
     or new.role is distinct from old.role
     or new.roles is distinct from old.roles
     or new.is_active is distinct from old.is_active
     or new.must_change_password is distinct from old.must_change_password
     or new.security_question is distinct from old.security_question
     or new.security_answer_hash is distinct from old.security_answer_hash
     or new.recovery_authorized_at is distinct from old.recovery_authorized_at
     or new.recovery_authorized_by is distinct from old.recovery_authorized_by
     or new.recovery_token_hash is distinct from old.recovery_token_hash
     or new.recovery_expires_at is distinct from old.recovery_expires_at
     or new.password_changed_at is distinct from old.password_changed_at
     or new.is_superadmin is distinct from old.is_superadmin
     or new.designation is distinct from old.designation
     or new.is_permanently_deleted is distinct from old.is_permanently_deleted
     or new.deleted_at is distinct from old.deleted_at
     or new.deleted_reason is distinct from old.deleted_reason
     or new.deleted_by is distinct from old.deleted_by
     or new.custom_grants is distinct from old.custom_grants
     or new.custom_restrictions is distinct from old.custom_restrictions
     or new.backup_key_hash is distinct from old.backup_key_hash
     or new.backup_key_generated_at is distinct from old.backup_key_generated_at
     or new.backup_key_used_at is distinct from old.backup_key_used_at then
    raise exception 'SECURITY_VIOLATION: Privileged or security-sensitive user_profiles fields can only be modified by server-side service_role.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_user_profiles_privileged_columns on public.user_profiles;
create trigger trg_protect_user_profiles_privileged_columns
  before update on public.user_profiles
  for each row
  execute function public.protect_user_profiles_privileged_columns();

-- ----------------------------------------------------------------------------
-- 4. Harden audit_logs (Admin/Superadmin/service_role SELECT; service_role writes only)
-- ----------------------------------------------------------------------------
drop policy if exists "Authenticated users can read audit_logs" on public.audit_logs;
drop policy if exists "Service role full access on audit_logs" on public.audit_logs;

revoke all on table public.audit_logs from anon, authenticated;
grant select on table public.audit_logs to authenticated;
grant all on table public.audit_logs to service_role, postgres;

create policy "audit_logs_service_all" on public.audit_logs
  for all
  to service_role
  using (public.is_service_role())
  with check (public.is_service_role());

create policy "audit_logs_admin_select" on public.audit_logs
  for select
  to authenticated
  using (public.is_admin_or_superadmin());

-- ----------------------------------------------------------------------------
-- 5. Replace permissive using (true) SELECT policies on operational tables
--    so only active authenticated RouteX users (or service_role) can read them.
-- ----------------------------------------------------------------------------
drop policy if exists "allow_select_departments" on public.departments;
create policy "allow_select_departments" on public.departments
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_custom_roles" on public.custom_roles;
create policy "allow_select_custom_roles" on public.custom_roles
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_department_memberships" on public.user_department_memberships;
create policy "allow_select_department_memberships" on public.user_department_memberships
  for select to authenticated, service_role
  using (public.is_service_role() or user_id = auth.uid() or public.is_admin_or_superadmin());

drop policy if exists "allow_select_clients" on public.clients;
create policy "allow_select_clients" on public.clients
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_client_requirements" on public.client_document_requirements;
create policy "allow_select_client_requirements" on public.client_document_requirements
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_trucks" on public.trucks;
create policy "allow_select_trucks" on public.trucks
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_employees" on public.employees;
create policy "allow_select_employees" on public.employees
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_deliveries" on public.deliveries;
create policy "allow_select_deliveries" on public.deliveries
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_delivery_dropoffs" on public.delivery_dropoffs;
create policy "allow_select_delivery_dropoffs" on public.delivery_dropoffs
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_delivery_documents" on public.delivery_documents;
create policy "allow_select_delivery_documents" on public.delivery_documents
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_company_expenses" on public.company_expenses;
create policy "allow_select_company_expenses" on public.company_expenses
  for select to authenticated, service_role
  using (public.is_active_routex_user());

drop policy if exists "allow_select_delivery_activity" on public.delivery_activity;
create policy "allow_select_delivery_activity" on public.delivery_activity
  for select to authenticated, service_role
  using (public.is_active_routex_user());

-- Grant authenticated execute on read-safe helper functions only
grant execute on function public.is_service_role() to authenticated, service_role;
grant execute on function public.is_active_routex_user() to authenticated, service_role;
grant execute on function public.is_admin_or_superadmin() to authenticated, service_role;
grant execute on function public.can_write_operations() to authenticated, service_role;
grant execute on function public.can_write_finance() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
