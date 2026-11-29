BEGIN;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'private_auth.prepare_request';
NOTIFY pgrst, 'reload config';

COMMIT;
