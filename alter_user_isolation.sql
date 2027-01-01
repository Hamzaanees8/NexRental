-- 1. Rename any existing 'Staff' role to 'User' and set default role to 'User'
UPDATE app_users SET role = 'User' WHERE role = 'Staff';
ALTER TABLE app_users ALTER COLUMN role SET DEFAULT 'User';

-- 2. Add created_by column to all data tables for per-user data isolation
DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'vehicles',
    'customers',
    'drivers',
    'rentals',
    'trips',
    'maintenance_records',
    'financial_transactions',
    'challans',
    'partners',
    'partner_transactions',
    'foreign_currency_reserves'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES app_users(id) ON DELETE SET NULL',
        t
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
