BEGIN;

GRANT EXECUTE ON FUNCTION private_auth.prepare_request()
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload config';

COMMIT;
