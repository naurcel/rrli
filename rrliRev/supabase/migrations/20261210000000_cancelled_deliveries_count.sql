-- Cancelled deliveries count in the totals (owner decision 2026-12-04, replacing SRS v2.1
-- Clarifications 3 and 6). A cancelled trip needs no POD and may have ₱0 revenue, but an
-- unknown amount still keeps it incomplete.
create or replace function public.auto_reconcile_delivery_financial_state()
returns trigger
language plpgsql
as $$
declare
  v_has_unresolved_dropoffs boolean := false;
  v_dropoff_count integer := 0;
  v_missing_pod_count integer := 0;
  v_cancelled boolean := coalesce(new.delivery_status, '') = 'Cancelled';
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
    or new.delivery_rate is null
    or new.client_id is null
    or v_has_unresolved_dropoffs
    or (not v_cancelled and (
      coalesce(new.delivery_rate, 0) = 0
      or v_dropoff_count = 0
      or v_missing_pod_count > 0
    ))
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

-- Re-evaluate existing cancelled deliveries.
update public.deliveries set updated_at = updated_at where delivery_status = 'Cancelled';
