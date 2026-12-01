-- Persistent storage for delivery and finance backdating approval tickets.
-- Ensures requests created in any route or serverless instance are immediately
-- visible to requesters ("My Requests") and administrators ("Requests Queue").

create table if not exists public.backdating_tickets (
  id text primary key,
  domain text not null check (domain in ('delivery', 'finance')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by_username text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_backdating_tickets_domain_created
  on public.backdating_tickets (domain, created_at desc);

create index if not exists idx_backdating_tickets_domain_status
  on public.backdating_tickets (domain, status);

create index if not exists idx_backdating_tickets_requester
  on public.backdating_tickets (domain, lower(requested_by_username));

alter table public.backdating_tickets enable row level security;

drop policy if exists "Service role manages backdating tickets" on public.backdating_tickets;
create policy "Service role manages backdating tickets"
  on public.backdating_tickets
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

grant all on table public.backdating_tickets to service_role;
