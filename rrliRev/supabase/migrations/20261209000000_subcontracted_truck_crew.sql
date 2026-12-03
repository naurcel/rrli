-- SRS DR-024 / FR-026: a Subcontracted truck records its provider's driver and helper/s.
-- The subcontractor's crew are not RRLI employees, so they are kept as names on the truck.
alter table public.trucks add column if not exists driver_name text;
alter table public.trucks add column if not exists helper_name text;

-- Earlier versions kept the subcontractor's driver only as the contact person.
update public.trucks
set driver_name = contact_person
where ownership_type = 'Subcontracted' and driver_name is null and contact_person is not null;
