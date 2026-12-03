-- Demo records for the RouteX test project: 4 trucks, 3 crew members, 5 deliveries with their
-- Locations, and 3 Company Finance entries, written to look like ordinary records.
-- Run by hand against a test project only, never production data:
--   npx supabase db query --linked -f supabase/sample_records.sql
-- supabase/sample_records_cleanup.sql removes exactly these records.
do $$
declare
  admin_id uuid;
  admin_name text;
  drv uuid; h1 uuid; h2 uuid;
  t record;
  d uuid;
begin
  if exists (select 1 from public.deliveries where waybill_number in ('3107', '3112', '3115', '3121', '3124')) then
    raise exception 'demo records already exist';
  end if;

  select id, username into admin_id, admin_name from public.user_profiles where is_superadmin limit 1;
  if admin_id is null then
    raise exception 'no Superadmin account to record as the creator';
  end if;

  insert into public.trucks (plate_number, truck_type, truck_temperature, storage_capability, ownership_type, rate_basis, provider, contact_person, is_active)
  values ('NDA 4821', '6-Wheeler', '2°C–4°C', 'Chilled', 'Owned', 'Redeemed Rate', null, null, true),
         ('NBX 3307', '4-Wheeler', '2°C–4°C', 'Dry', 'Owned', 'Redeemed Rate', null, null, true),
         ('NCF 6194', '4-Wheeler', '2°C–4°C', 'Chilled', 'Owned', 'Redeemed Rate', null, null, true),
         ('CAV 7352', '4-Wheeler', '-18°C', 'Freezer', 'Subcontracted', 'Trucker Rate', 'JRM Trucking Services', 'Romeo Villanueva', true)
  on conflict (plate_number) do nothing;

  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'DRV-7C41E2A9', 'Reynaldo Dela Cruz', 'Driver', true, '09171234581', now(), now())
  returning id into drv;
  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'HLP-2B9D50F3', 'Joel Santos', 'Helper', true, '09182345672', now(), now())
  returning id into h1;
  insert into public.employees (id, employee_code, full_name, assignment_type, is_active, contact_number, created_at, updated_at)
  values (gen_random_uuid(), 'HLP-E6A1C784', 'Arnel Mendoza', 'Helper', true, '09193456763', now(), now())
  returning id into h2;

  -- 1. Owned 4-Wheeler, two Locations, everything known and POD uploaded: finalized.
  select * into t from public.trucks where plate_number = 'NCF 6194';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes)
  values ('3107', '2026-12-01', (select id from public.clients where name = 'Rancel'), t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 85, 62.5, 2500, 300, 'SLEX 150 x 2', 150, 400, 800, 250, 600, 0, 'not_applicable', 12000, 0, 'Verified', drv, h1,
    'finalized', now(), admin_id, admin_id, null)
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Rancel Makati', 'Makati City', 100, 'confirmed', 1, true, true),
         (d, 2, 'Rancel Pasay', 'Pasay City', 50, 'confirmed', 1, true, true);

  -- 2. Owned 6-Wheeler with two helpers and additional charges, three Locations: finalized.
  select * into t from public.trucks where plate_number = 'NDA 4821';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id, helper2_id,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes)
  values ('3112', '2026-12-02', (select id from public.clients where name = 'LANDERS'), t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 120, 62.5, 3200, 450, 'SLEX 225 x 2', 200, 400, 800, 500, 1200, 0, 'not_applicable', 15000, 1000, 'Verified', drv, h1, h2,
    'finalized', now(), admin_id, admin_id, 'Two helpers for the three-stop south route.')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Landers Alabang', 'Muntinlupa City', 100, 'confirmed', 2, true, true),
         (d, 2, 'Landers Sta. Rosa', 'Santa Rosa, Laguna', 100, 'confirmed', 1, true, true),
         (d, 3, 'Landers Calamba', 'Calamba, Laguna', 0, 'not_applicable', 1, true, true);

  -- 3. Subcontracted 4-Wheeler: one subcontractor total in other_expenses, no crew: finalized.
  select * into t from public.trucks where plate_number = 'CAV 7352';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, diesel_expenses_status, toll_gate_expenses, toll_gate_expenses_status, entry_fees, entry_fees_status,
    driver_allowance, driver_allowance_status, driver_daily_rate, driver_daily_rate_status, helper_allowance, helper_allowance_status,
    helper_daily_rate, helper_daily_rate_status, other_expenses, delivery_rate, additional_charges, pod_status,
    financial_state, financial_finalized_at, financial_finalized_by, created_by, notes, rate_basis)
  values ('3115', '2026-12-02', (select id from public.clients where name = 'VANGUARD'), t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 60, 0, 0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable',
    0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable', 0, 'not_applicable', 6200, 9000, 0, 'Verified',
    'finalized', now(), admin_id, admin_id, null, 'Trucker Rate')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Vanguard Quezon City', 'Quezon City', 0, 'not_applicable', 1, true, true);

  -- 4. Owned truck with an unknown toll amount: stays incomplete.
  select * into t from public.trucks where plate_number = 'NBX 3307';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_expenses_status, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, created_by, notes)
  values ('3121', '2026-12-03', (select id from public.clients where name = 'FLYACE'), t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 70, 62.5, 1800, 0, 'unknown', 100, 400, 800, 250, 600, 0, 'not_applicable', 8500, 0, 'Verified', drv, h1,
    'incomplete', admin_id, 'Toll receipt not yet submitted by the driver.')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'Flyace Marikina', 'Marikina City', 100, 'confirmed', 1, true, true);

  -- 5. Owned truck, all amounts known, but one of two Locations has no POD: stays incomplete.
  select * into t from public.trucks where plate_number = 'NCF 6194';
  insert into public.deliveries (waybill_number, delivery_date, client_id, truck_id, truck_type_snapshot, truck_temperature_snapshot, truck_ownership_snapshot,
    origin, distance_km, fuel_rate, diesel_expenses, toll_gate_expenses, toll_gate_breakdown, entry_fees, driver_allowance, driver_daily_rate,
    helper_allowance, helper_daily_rate, other_expenses, other_expenses_status, delivery_rate, additional_charges, pod_status, driver_id, helper_id,
    financial_state, created_by, notes)
  values ('3124', '2026-12-03', (select id from public.clients where name = 'MCCI'), t.id, t.truck_type, t.truck_temperature, t.ownership_type,
    'Taguig Warehouse', 95, 62.5, 2000, 200, 'NLEX 200', 150, 400, 800, 250, 600, 0, 'not_applicable', 10000, 0, 'Incomplete', drv, h2,
    'incomplete', admin_id, 'Malabon receiving copy to follow.')
  returning id into d;
  insert into public.delivery_dropoffs (delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, dropoff_count, pod_submitted, supporting_docs_complete)
  values (d, 1, 'MCCI Valenzuela', 'Valenzuela City', 100, 'confirmed', 1, true, true),
         (d, 2, 'MCCI Malabon', 'Malabon City', 50, 'confirmed', 1, false, false);

  -- Company Finance: two Outgoing, one Incoming.
  insert into public.company_expenses (description, amount, expense_date, category, notes, transaction_type, created_by)
  values ('Office electricity bill (November)', 4500, '2026-12-01', 'Company Expenses', null, 'Outgoing', admin_name),
         ('Truck wash and cleaning supplies', 1200, '2026-12-02', 'Company Expenses', null, 'Outgoing', admin_name),
         ('Warehouse space sublease (December)', 6000, '2026-12-03', 'Company Expenses', null, 'Incoming', admin_name);
end $$;
