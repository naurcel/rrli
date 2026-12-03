-- Full database backup support (SRS Appendix B, TBD-005 / TBD-006).
--
-- The Supabase Admin API does not return password hashes, so a backup made through it
-- could only restore accounts with new passwords. This function lets the server-side
-- backup (service_role only) read the login accounts with their bcrypt hashes, so a
-- restore keeps every user's existing password.

create or replace function public.backup_export_auth_users()
returns table (
  id uuid,
  email text,
  phone text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb,
  raw_app_meta_data jsonb,
  banned_until timestamptz,
  created_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select
    u.id,
    u.email::text,
    u.phone::text,
    u.encrypted_password::text,
    u.email_confirmed_at,
    u.raw_user_meta_data,
    u.raw_app_meta_data,
    u.banned_until,
    u.created_at
  from auth.users u
  order by u.created_at;
$$;

revoke all on function public.backup_export_auth_users() from public;
revoke all on function public.backup_export_auth_users() from anon;
revoke all on function public.backup_export_auth_users() from authenticated;
grant execute on function public.backup_export_auth_users() to service_role;
