-- RouteX: POD / supporting-document storage (SRS DR-010, DR-021, OR-002, UC-06)
--
-- The clean baseline dropped two things the documents API depends on:
--   1. the private "delivery-documents" Storage bucket, and
--   2. a unique key for delivery_documents(delivery_id, dropoff_id, requirement_key),
--      which the upload's upsert (ON CONFLICT) requires.
-- Without them every upload failed and the API silently fell back to in-memory
-- storage, so viewers saw a placeholder instead of the uploaded file.

-- 1. Private bucket (also used by /api/deliveries/supporting-documents and /api/trucks/photo)
-- (files are served only through short-lived signed URLs).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'delivery-documents',
  'delivery-documents',
  false,
  15728640, -- 15 MB: the largest per-route API limit (supporting documents); PODs are capped at 10 MB by their API
  null      -- PODs, supporting documents (incl. CSV/XLS) and truck photos share this bucket; the APIs validate file types
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. One document row per Location and requirement: keep the newest duplicate.
delete from public.delivery_documents d
using public.delivery_documents newer
where d.delivery_id = newer.delivery_id
  and d.dropoff_id is not distinct from newer.dropoff_id
  and d.requirement_key = newer.requirement_key
  and (d.updated_at, d.id) < (newer.updated_at, newer.id);

create unique index if not exists delivery_documents_delivery_dropoff_requirement_key
  on public.delivery_documents (delivery_id, dropoff_id, requirement_key);

-- 3. Supporting documents (SRS: upload and retrieve supporting documents).
--    The app keeps a list of {name, dropoffId, storeName, fileUrl, uploadedAt}; the files
--    themselves are in the bucket above. Without this column the list was dropped on save.
alter table public.deliveries
  add column if not exists supporting_documents jsonb not null default '[]'::jsonb;

-- Expose it through the ledger view (same columns, one appended at the end).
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
  d.supporting_documents
from public.deliveries d
left join public.clients c on c.id = d.client_id
left join public.trucks t on t.id = d.truck_id
left join public.employees drv on drv.id = d.driver_id
left join public.employees hlp on hlp.id = d.helper_id;
