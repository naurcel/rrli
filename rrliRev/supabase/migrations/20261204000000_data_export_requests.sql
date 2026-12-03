-- Server-side storage for Settings -> Export Data requests.
-- Previously these lived only in each browser's localStorage, so an Admin on another
-- computer could never see or approve them. Accessed only through the service role by
-- /api/reports/export-requests, which enforces who can list, request, approve, and download.

create table if not exists public.data_export_requests (
  id text primary key,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  package_type text not null check (package_type in ('datasets_csv', 'datasets_xlsx', 'database_json', 'database_sql')),
  requested_by_user_id text not null,
  requested_by_username text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_data_export_requests_created
  on public.data_export_requests (created_at desc);

create index if not exists idx_data_export_requests_requester
  on public.data_export_requests (requested_by_user_id, created_at desc);

create index if not exists idx_data_export_requests_status
  on public.data_export_requests (status);

alter table public.data_export_requests enable row level security;

drop policy if exists "Service role manages data export requests" on public.data_export_requests;
create policy "Service role manages data export requests"
  on public.data_export_requests
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

revoke all on table public.data_export_requests from anon, authenticated;
grant all on table public.data_export_requests to service_role;
