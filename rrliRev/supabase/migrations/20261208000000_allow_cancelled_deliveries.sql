-- FR-019: a delivery can be marked Cancelled and restored to Completed.
-- An archived migration left a check that allowed only 'Completed', so cancelling failed.
alter table public.deliveries drop constraint if exists deliveries_delivery_status_check;
alter table public.deliveries
  add constraint deliveries_delivery_status_check
  check (delivery_status in ('Completed', 'Cancelled'));
