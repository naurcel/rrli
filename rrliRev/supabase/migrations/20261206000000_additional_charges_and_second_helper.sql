-- SRS v2.1 alignment and POD upload fix, 2026-12-04.
--
-- 1. Additional charges (FR-010, DR-005). RRLI decided additional charges count as
--    delivery revenue. delivery_rate keeps holding the delivery's total revenue, so
--    every existing revenue, net income and margin calculation stays correct;
--    additional_charges records how much of that total is additional charges, so
--    forms can show the base rate and the charges separately.
--
-- 2. Second helper (FR-010, BR-003: one driver and one to two helpers). Deliveries
--    could only reference one helper, so a second helper was lost. helper2_id stores
--    the second helper. Helper pay stays combined in helper_allowance and
--    helper_daily_rate, as before.

-- 3. POD document status. The live delivery_documents table only accepts Missing,
--    Submitted, Verified and Rejected (that rule was never in the migrations, and the
--    baseline still said 'missing'). Record it here so every environment matches.
--    An uploaded POD is stored as Submitted; upload alone satisfies the POD rule.
update public.delivery_documents
   set status = initcap(status)
 where status in ('missing', 'submitted', 'verified', 'rejected');
alter table public.delivery_documents alter column status set default 'Missing';
alter table public.delivery_documents drop constraint if exists delivery_documents_status_check;
alter table public.delivery_documents
  add constraint delivery_documents_status_check
  check (status in ('Missing', 'Submitted', 'Verified', 'Rejected'));

alter table public.deliveries
  add column if not exists additional_charges numeric(12, 2) not null default 0,
  add column if not exists helper2_id uuid references public.employees(id) on delete set null;

alter table public.deliveries drop constraint if exists deliveries_additional_charges_valid;
alter table public.deliveries
  add constraint deliveries_additional_charges_valid
  check (additional_charges >= 0 and additional_charges <= delivery_rate);

alter table public.deliveries drop constraint if exists deliveries_helpers_distinct;
alter table public.deliveries
  add constraint deliveries_helpers_distinct
  check (helper2_id is null or helper_id is null or helper2_id <> helper_id);

create or replace view public.delivery_ledger as
select
  d.id,
  d.waybill_number,
  d.delivery_date,
  d.recording_delayed,
  d.client_id,
  d.truck_id,
  d.driver_id,
  d.helper_id,
  d.truck_type_snapshot,
  d.truck_temperature_snapshot,
  d.truck_ownership_snapshot,
  d.rate_basis,
  d.origin,
  d.distance_km,
  d.fuel_rate,
  d.diesel_expenses,
  d.diesel_expenses_status,
  d.toll_gate_expenses,
  d.toll_gate_expenses_status,
  d.toll_gate_breakdown,
  d.entry_fees,
  d.entry_fees_status,
  d.driver_allowance,
  d.driver_allowance_status,
  d.driver_daily_rate,
  d.driver_daily_rate_status,
  d.helper_allowance,
  d.helper_allowance_status,
  d.helper_daily_rate,
  d.helper_daily_rate_status,
  d.other_expenses,
  d.other_expenses_status,
  d.total_expenses,
  d.delivery_rate,
  d.net_income,
  d.profit_margin,
  d.pod_status,
  d.delivery_status,
  d.version,
  d.financial_state,
  d.financial_finalized_at,
  d.financial_finalized_by,
  d.notes,
  d.created_by,
  d.created_at,
  d.updated_at,
  c.name as client_name,
  c.is_active as client_is_active,
  t.plate_number,
  t.truck_type,
  t.truck_temperature,
  t.storage_capability,
  t.ownership_type,
  t.rate_basis as truck_rate_basis,
  t.provider,
  t.contact_person,
  t.is_active as truck_is_active,
  drv.full_name as driver_name,
  hlp.full_name as helper_name,
  d.supporting_documents,
  d.additional_charges,
  d.helper2_id,
  hlp2.full_name as helper2_name
from public.deliveries d
left join public.clients c on c.id = d.client_id
left join public.trucks t on t.id = d.truck_id
left join public.employees drv on drv.id = d.driver_id
left join public.employees hlp on hlp.id = d.helper_id
left join public.employees hlp2 on hlp2.id = d.helper2_id;
