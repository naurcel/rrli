-- Removes the records added by supabase/sample_records.sql.
-- Locations (delivery_dropoffs) are removed with their deliveries.
delete from public.deliveries where waybill_number like 'SAMPLE-WB-%';
delete from public.employees where employee_code like 'SAMPLE-%';
delete from public.company_expenses where source_ref = 'SAMPLE';
