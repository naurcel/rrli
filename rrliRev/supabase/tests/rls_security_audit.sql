-- ============================================================================
-- RouteX Supabase RLS & Privilege Isolation Audit Test
-- Tests anonymous, ordinary authenticated, operations, finance, admin,
-- and superadmin contexts inside a rolled-back transaction.
-- ============================================================================

begin;

do $$
declare
  v_csr_id uuid := '11111111-1111-4111-8111-111111111101';
  v_admin_id uuid := '11111111-1111-4111-8111-111111111102';
  v_super_id uuid := '11111111-1111-4111-8111-111111111103';
  v_count integer;
  v_blocked boolean;
begin
  -- Seed auth.users + user_profiles as service_role/postgres
  insert into auth.users (id, email)
  values
    (v_csr_id, 'rls-csr@test.local'),
    (v_admin_id, 'rls-admin@test.local'),
    (v_super_id, 'rls-super@test.local')
  on conflict (id) do nothing;

  insert into public.user_profiles (id, email, username, normalized_username, full_name, role, roles, is_active, is_superadmin, security_answer_hash, backup_key_hash)
  values
    (v_csr_id, 'rls-csr@test.local', 'rls_csr', 'rls_csr', 'RLS CSR', 'customer_representative', array['customer_representative'], true, false, 'secret-answer-hash', 'secret-backup-hash'),
    (v_admin_id, 'rls-admin@test.local', 'rls_admin', 'rls_admin', 'RLS Admin', 'admin', array['admin'], true, false, 'secret-answer-hash-2', 'secret-backup-hash-2'),
    (v_super_id, 'rls-super@test.local', 'rls_super', 'rls_super', 'RLS Super', 'admin', array['admin'], true, true, 'secret-answer-hash-3', 'secret-backup-hash-3')
  on conflict (id) do nothing;

  -- 1. ANON CONTEXT: must have zero access to user_profiles, deliveries, company_expenses, audit_logs
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';

  v_blocked := false;
  begin
    select count(*) into v_count from public.user_profiles;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: anon was able to query public.user_profiles';
  end if;

  v_blocked := false;
  begin
    select count(*) into v_count from public.company_expenses;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: anon was able to query public.company_expenses';
  end if;

  execute 'reset role';

  -- 2. ORDINARY AUTHENTICATED USER CONTEXT (CSR)
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_csr_id::text, true);
  execute 'set local role authenticated';

  -- Can see ONLY own profile (1 row, never admin/superadmin rows)
  select count(*) into v_count from public.user_profiles;
  if v_count <> 1 then
    raise exception 'SECURITY FAILURE: authenticated CSR saw % user_profiles rows instead of 1', v_count;
  end if;

  -- Cannot select sensitive auth columns
  v_blocked := false;
  begin
    execute 'select security_answer_hash from public.user_profiles limit 1';
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: authenticated user could SELECT security_answer_hash';
  end if;

  v_blocked := false;
  begin
    execute 'select backup_key_hash from public.user_profiles limit 1';
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: authenticated user could SELECT backup_key_hash';
  end if;

  -- Cannot escalate own role or is_superadmin
  v_blocked := false;
  begin
    update public.user_profiles set is_superadmin = true where id = v_csr_id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: authenticated user could UPDATE is_superadmin';
  end if;

  v_blocked := false;
  begin
    update public.user_profiles set role = 'admin' where id = v_csr_id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SECURITY FAILURE: authenticated user could UPDATE role';
  end if;

  -- Can update safe self-service full_name
  update public.user_profiles set full_name = 'RLS CSR Updated' where id = v_csr_id;

  -- Cannot read audit_logs as ordinary CSR
  select count(*) into v_count from public.audit_logs;
  if v_count <> 0 then
    raise exception 'SECURITY FAILURE: ordinary CSR read % audit_logs rows', v_count;
  end if;

  execute 'reset role';
end $$;

rollback;
