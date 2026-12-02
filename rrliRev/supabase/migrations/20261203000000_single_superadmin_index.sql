-- Enforce at the database level that at most one Superadmin account can exist.
create unique index if not exists idx_user_profiles_single_superadmin
  on public.user_profiles (is_superadmin)
  where is_superadmin = true;
