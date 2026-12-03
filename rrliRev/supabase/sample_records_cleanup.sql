-- Removes exactly the demo records added by supabase/sample_records.sql.
-- Locations (delivery_dropoffs) are removed with their deliveries.
delete from public.deliveries
where waybill_number in ('3107', '3112', '3115', '3121', '3124');
delete from public.employees where employee_code in ('DRV-7C41E2A9', 'HLP-2B9D50F3', 'HLP-E6A1C784');
delete from public.trucks
where plate_number in ('NDA 4821', 'NBX 3307', 'NCF 6194', 'CAV 7352')
  and not exists (select 1 from public.deliveries d where d.truck_id = trucks.id);
delete from public.company_expenses
where (description, expense_date) in (
  ('Office electricity bill (November)', date '2026-12-01'),
  ('Truck wash and cleaning supplies', date '2026-12-02'),
  ('Warehouse space sublease (December)', date '2026-12-03')
);
