-- Removes the demo deliveries added on 2026-12-04 (waybills 2301-2347) and the four drivers added with them.
-- Locations and POD document rows go with their deliveries. The POD files stay in storage
-- under <delivery id>/...; list the delivery ids first if you also want to delete those files.
delete from public.deliveries where waybill_number in ('2301', '2302', '2303', '2304', '2305', '2306', '2307', '2308', '2309', '2310', '2311', '2312', '2313', '2314', '2315', '2316', '2317', '2318', '2319', '2320', '2321', '2322', '2323', '2324', '2325', '2326', '2327', '2328', '2329', '2330', '2331', '2332', '2333', '2334', '2335', '2336', '2337', '2338', '2339', '2340', '2341', '2342', '2343', '2344', '2345', '2346', '2347');
delete from public.employees where employee_code in ('DRV-0DA7D8E1', 'DRV-3A822777', 'DRV-7BA05A7B', 'DRV-3B456FCB');
