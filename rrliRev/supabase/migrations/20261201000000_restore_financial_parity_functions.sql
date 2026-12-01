-- ============================================================================
-- 20261201000000_restore_financial_parity_functions.sql
-- Restores the canonical SQL financial helper functions used by
-- supabase/tests/financial_integrity_parity.sql and database parity checks.
-- ============================================================================

begin;

create or replace function public.resolved_expense_amount(
  p_amount numeric,
  p_status public.expense_resolution_status
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_status = 'unknown' then null
    when p_status = 'not_applicable' then 0::numeric
    when p_amount is not null and p_amount >= 0 then p_amount
    else null
  end;
$$;

create or replace function public.calculate_delivery_expenses(
  p_diesel numeric, p_diesel_status public.expense_resolution_status,
  p_toll numeric, p_toll_status public.expense_resolution_status,
  p_entry numeric, p_entry_status public.expense_resolution_status,
  p_driver_allowance numeric, p_driver_allowance_status public.expense_resolution_status,
  p_driver_rate numeric, p_driver_rate_status public.expense_resolution_status,
  p_helper_allowance numeric, p_helper_allowance_status public.expense_resolution_status,
  p_helper_rate numeric, p_helper_rate_status public.expense_resolution_status,
  p_other numeric, p_other_status public.expense_resolution_status
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case when
    public.resolved_expense_amount(p_diesel, p_diesel_status) is null or
    public.resolved_expense_amount(p_toll, p_toll_status) is null or
    public.resolved_expense_amount(p_entry, p_entry_status) is null or
    public.resolved_expense_amount(p_driver_allowance, p_driver_allowance_status) is null or
    public.resolved_expense_amount(p_driver_rate, p_driver_rate_status) is null or
    public.resolved_expense_amount(p_helper_allowance, p_helper_allowance_status) is null or
    public.resolved_expense_amount(p_helper_rate, p_helper_rate_status) is null or
    public.resolved_expense_amount(p_other, p_other_status) is null
  then null else
    public.resolved_expense_amount(p_diesel, p_diesel_status) +
    public.resolved_expense_amount(p_toll, p_toll_status) +
    public.resolved_expense_amount(p_entry, p_entry_status) +
    public.resolved_expense_amount(p_driver_allowance, p_driver_allowance_status) +
    public.resolved_expense_amount(p_driver_rate, p_driver_rate_status) +
    public.resolved_expense_amount(p_helper_allowance, p_helper_allowance_status) +
    public.resolved_expense_amount(p_helper_rate, p_helper_rate_status) +
    public.resolved_expense_amount(p_other, p_other_status)
  end;
$$;

create or replace function public.calculate_profit_margin(
  p_revenue numeric,
  p_net_income numeric
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_revenue is null or p_revenue = 0 or p_net_income is null then null
    else p_net_income / p_revenue * 100
  end;
$$;

revoke all on function public.resolved_expense_amount(numeric, public.expense_resolution_status) from anon;
revoke all on function public.calculate_delivery_expenses(
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status
) from anon;
revoke all on function public.calculate_profit_margin(numeric, numeric) from anon;

grant execute on function public.resolved_expense_amount(numeric, public.expense_resolution_status) to authenticated, service_role;
grant execute on function public.calculate_delivery_expenses(
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status,
  numeric, public.expense_resolution_status
) to authenticated, service_role;
grant execute on function public.calculate_profit_margin(numeric, numeric) to authenticated, service_role;

commit;
