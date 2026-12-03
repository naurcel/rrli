-- RouteX: automatic delivery finalization (SRS v2.1 DR-006, FR-012, Clarification 5)
--
-- A delivery is finalized automatically, with no separate step, once:
--   * every expense amount is confirmed or not applicable (none unknown),
--   * revenue is recorded and a client is linked, and
--   * every Location (delivery_dropoffs row) has an uploaded POD.
-- Until then it stays incomplete. financial_finalized_at records WHEN it became
-- finalized (shown as the "Completed" date in the UI); it is kept while the
-- delivery stays finalized and cleared if the delivery becomes incomplete again.

create or replace function public.auto_reconcile_delivery_financial_state()
returns trigger language plpgsql as $$
declare
  v_has_unresolved_dropoffs boolean := false;
  v_dropoff_count integer := 0;
  v_missing_pod_count integer := 0;
begin
  select
    count(*),
    count(*) filter (where pod_submitted is not true),
    coalesce(bool_or(entry_fee_status = 'unknown' or (entry_fee_status = 'confirmed' and entry_fee is null)), false)
  into v_dropoff_count, v_missing_pod_count, v_has_unresolved_dropoffs
  from public.delivery_dropoffs
  where delivery_id = new.id;

  if new.diesel_expenses_status = 'unknown' or (new.diesel_expenses_status = 'confirmed' and new.diesel_expenses is null)
    or new.toll_gate_expenses_status = 'unknown' or (new.toll_gate_expenses_status = 'confirmed' and new.toll_gate_expenses is null)
    or new.entry_fees_status = 'unknown' or (new.entry_fees_status = 'confirmed' and new.entry_fees is null)
    or new.driver_allowance_status = 'unknown' or (new.driver_allowance_status = 'confirmed' and new.driver_allowance is null)
    or new.driver_daily_rate_status = 'unknown' or (new.driver_daily_rate_status = 'confirmed' and new.driver_daily_rate is null)
    or new.helper_allowance_status = 'unknown' or (new.helper_allowance_status = 'confirmed' and new.helper_allowance is null)
    or new.helper_daily_rate_status = 'unknown' or (new.helper_daily_rate_status = 'confirmed' and new.helper_daily_rate is null)
    or new.other_expenses_status = 'unknown' or (new.other_expenses_status = 'confirmed' and new.other_expenses is null)
    or coalesce(new.delivery_rate, 0) = 0
    or new.client_id is null
    or v_has_unresolved_dropoffs
    or v_dropoff_count = 0
    or v_missing_pod_count > 0
  then
    new.financial_state := 'incomplete';
    new.financial_finalized_at := null;
    new.financial_finalized_by := null;
  else
    new.financial_state := 'finalized';
    -- Keep the first finalization time; stamp it only on the transition.
    if tg_op = 'INSERT' or old.financial_state is distinct from 'finalized' or new.financial_finalized_at is null then
      new.financial_finalized_at := coalesce(
        case when tg_op = 'UPDATE' and old.financial_state = 'finalized' then old.financial_finalized_at end,
        now()
      );
    end if;
  end if;

  return new;
end;
$$;

-- Location changes (POD uploads, entry fee resolution, added/removed Locations)
-- re-run the parent delivery's reconciliation by touching the delivery row.
create or replace function public.touch_delivery_after_dropoff_change()
returns trigger language plpgsql as $$
begin
  update public.deliveries
     set updated_at = now()
   where id = coalesce(new.delivery_id, old.delivery_id);
  return null;
end;
$$;

drop trigger if exists trg_touch_delivery_after_dropoff_change on public.delivery_dropoffs;
create trigger trg_touch_delivery_after_dropoff_change
  after insert or update of pod_submitted, entry_fee, entry_fee_status or delete
  on public.delivery_dropoffs
  for each row
  execute function public.touch_delivery_after_dropoff_change();

-- Re-evaluate existing rows once so current data follows the rule.
update public.deliveries set updated_at = updated_at;
