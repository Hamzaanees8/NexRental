-- 1. Add Affiliate reference to drivers table
ALTER TABLE drivers
ADD COLUMN IF NOT EXISTS affiliated_id UUID REFERENCES customers(id) ON DELETE SET NULL;

-- 2. Create app_users table for authentication and user management
CREATE TABLE IF NOT EXISTS app_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Staff', -- 'Master Admin' | 'Admin' | 'Manager' | 'Staff'
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, username)
);

-- 3. Enable Row Level Security (RLS)
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow full access based on tenant_id" ON app_users;
CREATE POLICY "Allow full access based on tenant_id" ON app_users
FOR ALL USING (tenant_id = 'tgpmimpzlunsjtxdjikw');

-- 4. Seed default Master Admin (username: admin, password: admin123)
INSERT INTO app_users (tenant_id, name, username, password_hash, role, is_active)
VALUES (
    'tgpmimpzlunsjtxdjikw',
    'Master Admin',
    'admin',
    '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9',
    'Master Admin',
    true
)
ON CONFLICT (tenant_id, username) DO NOTHING;

NOTIFY pgrst, 'reload schema';
