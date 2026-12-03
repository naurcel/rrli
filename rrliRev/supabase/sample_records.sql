-- Run by hand against a test project only, never production data:
--   npx supabase db query --linked -f supabase/sample_records.sql
-- To remove the samples, run supabase/sample_records_cleanup.sql.
-- Sample records for the RouteX test project. Every record is tagged so it can be found and removed:
-- deliveries: waybill SAMPLE-WB-xxx; employees: code SAMPLE-xxx; company_expenses: source_ref SAMPLE.
do $$
declare
  admin_id uuid;
  admin_name text;
  drv uuid; h1 uuid; h2 uuid;
  c_rancel uuid; c_landers uuid; c_vanguard uuid; c_flyace uuid; c_mcci uuid;
  t record;
  d uuid;
begin
  if exists (select 1 from public.deliveries where waybill_number like 'SAMPLE-WB-%') then
    raise exception 'sample records already exist';
  end if;

  select id, username into admin_id, admin_name from public.user_profiles where is_superadmin limit 1;
  if admin_id is null then
    raise exception 'no Superadmin account to record as the creator';
  end if;

  select id into c_rancel from public.clients where name = 'Rancel';
  select id into c_landers from public.clients where name = 'LANDERS';
  select id into c_vanguard from public.clients where name = 'VANGUARD';
  select id into c_flyace from public.clients where name = 'FLYACE';
  select id into c_mcci from public.clients where name = 'MCCI';

  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'SAMPLE-DRV-01', 'Sample Driver Reyes', 'Driver', true, '09170000001', now(), now())
  returning id into drv;
  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'SAMPLE-HLP-01', 'Sample Helper Santos', 'Helper', true, '09170000002', now(), now())
  returning id into h1;
  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'SAMPLE-HLP-02', 'Sample Helper Cruz', 'Helper', true, '09170000003', now(), now())
  returning id into h2;

  -- 1. Owned 4-Wheeler, two Locations, everything known and POD uploaded: finalized.
  select * into t from public.trucks where plate_number = 'NKH 9313';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes)
  values ('SAMPLE-WB-001', '2026-12-01', c_rancel, t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 85, 62.5, 2500, 300, 'SLEX 150 x 2', 150, 400, 800, 250, 600, 0, 'not_applicable', 12000, 0, 'Verified', drv, h1,
    'finalized', now(), admin_id, admin_id, 'Sample record for testing.')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Sample Store Makati', 'Makati City', 100, 'confirmed', 1, true, true),
         (d, 2, 'Sample Store Pasay', 'Pasay City', 50, 'confirmed', 1, true, true);

  -- 2. Owned 6-Wheeler with two helpers and additional charges, three Locations: finalized.
  select * into t from public.trucks where plate_number = 'NLB 8295';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id, helper2_id,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes)
  values ('SAMPLE-WB-002', '2026-12-02', c_landers, t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 120, 62.5, 3200, 450, 'SLEX 225 x 2', 200, 400, 800, 500, 1200, 0, 'not_applicable', 15000, 1000, 'Verified', drv, h1, h2,
    'finalized', now(), admin_id, admin_id, 'Sample record for testing.')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Sample Branch Alabang', 'Muntinlupa City', 100, 'confirmed', 2, true, true),
         (d, 2, 'Sample Branch Sta. Rosa', 'Santa Rosa, Laguna', 100, 'confirmed', 1, true, true),
         (d, 3, 'Sample Branch Calamba', 'Calamba, Laguna', 0, 'not_applicable', 1, true, true);

  -- 3. Subcontracted 4-Wheeler: one subcontractor total in other_expenses, no crew: finalized.
  select * into t from public.trucks where plate_number = 'ABK 6828';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, diesel_expenses_status, toll_gate_expenses, toll_gate_expenses_status, entry_fees, entry_fees_status,
    driver_allowance, driver_allowance_status, driver_daily_rate, driver_daily_rate_status, helper_allowance, helper_allowance_status,
    helper_daily_rate, helper_daily_rate_status, other_expenses, delivery_rate, additional_charges, pod_status,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes)
  values ('SAMPLE-WB-003', '2026-12-02', c_vanguard, t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 60, 0, 0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable',
    0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable', 6200, 9000, 0, 'Verified',
    'finalized', now(), admin_id, admin_id, 'Sample record for testing (subcontracted).')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Sample Outlet Quezon City', 'Quezon City', 0, 'not_applicable', 1, true, true);

  -- 4. Owned truck with an unknown toll amount: stays incomplete.
  select * into t from public.trucks where plate_number = 'NKS 2540';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_expenses_status, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, created_by, notes)
  values ('SAMPLE-WB-004', '2026-12-03', c_flyace, t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 70, 62.5, 1800, 0, 'unknown', 100, 400, 800, 250, 600, 0, 'not_applicable', 8500, 0, 'Verified', drv, h1,
    'incomplete', admin_id, 'Sample record for testing (toll amount unknown).')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Sample Store Marikina', 'Marikina City', 100, 'confirmed', 1, true, true);

  -- 5. Owned truck, all amounts known, but one of two Locations has no POD: stays incomplete.
  select * into t from public.trucks where plate_number = 'NKT 2019';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, created_by, notes)
  values ('SAMPLE-WB-005', '2026-12-03', c_mcci, t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 95, 62.5, 2000, 200, 'NLEX 200', 150, 400, 800, 250, 600, 0, 'not_applicable', 10000, 0, 'Incomplete', drv, h2,
    'incomplete', admin_id, 'Sample record for testing (one POD missing).')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Sample Market Valenzuela', 'Valenzuela City', 100, 'confirmed', 1, true, true),
         (d, 2, 'Sample Market Malabon', 'Malabon City', 50, 'confirmed', 1, false, false);

  -- Company Finance: two Outgoing, one Incoming.
  insert into public.company_expenses (description, amount, expense_date, category, notes, transaction_type, created_by, source_ref)
  values ('Sample: office electricity bill', 4500, '2026-12-01', 'Company Expenses', 'Sample record for testing.', 'Outgoing', admin_name, 'SAMPLE'),
         ('Sample: truck washing supplies', 1200, '2026-12-02', 'Company Expenses', 'Sample record for testing.', 'Outgoing', admin_name, 'SAMPLE'),
         ('Sample: warehouse space sublease', 6000, '2026-12-03', 'Company Expenses', 'Sample record for testing.', 'Incoming', admin_name, 'SAMPLE');
end $$;
