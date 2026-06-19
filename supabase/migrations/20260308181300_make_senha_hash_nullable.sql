-- Make senha_hash nullable since we now use Supabase Auth instead of storing passwords in usuarios table
-- Users created via auth.admin.createUser have their passwords stored in auth.users, not usuarios.senha_hash

ALTER TABLE usuarios ALTER COLUMN senha_hash DROP NOT NULL;

COMMENT ON COLUMN usuarios.senha_hash IS 'Legacy password hash field - nullable since Supabase Auth is now used for authentication';
