# Collection discount production migration — December 12, 2026

## Result

Successfully applied `20261212000000_collection_treatment_discounts.sql` to the MyDentist production database on the authorized server using SSH key authentication. No Git commit, push, frontend deployment or production test payment was performed.

- Database container: `supabase-db`, PostgreSQL 15.8.
- Execution identity: `supabase_admin`, matching existing table/function ownership.
- SQL SHA-256: `d3f683860cae0856c54f423e978d3d633110760cbf76ca26713396520e92de1e`.
- Transaction committed; lock timeout 5 seconds, statement timeout 120 seconds.
- PostgREST schema reload notification issued by the migration.

## Backup and rehearsal

Protected server directory: `/root/backups/collection-discount-20261212` (directory mode 700, artifacts mode 600).

- `postgres-before.dump`: complete custom-format database backup, 5,956,901 bytes.
- `postgres-immediate-before.dump`: second backup immediately before application, 5,956,901 bytes.
- Both archives were readable by `pg_restore -l`; the first was restored for rehearsal.
- `roles-without-passwords.sql`: role metadata without role passwords.
- `checksums.sha256`, `production-migration.log`, `production-postflight.log`, and before/after aggregate snapshots retained on the server.

Rehearsal used a separate PostgreSQL cluster inside `dental-discount-rehearsal-20261212`, with Docker networking disabled and no TCP listener. Restored production schema, ownership, data, constraints and triggers; extension ACL restoration was excluded because the standalone restore does not generate the GraphQL wrapper targeted by its ACL. No authentication/session secrets or patient records were printed or copied into this repository.

Synthetic rehearsal tests passed for percentage treatment discounting, partial split payments, zero-cash full-discount receipts, audit trigger output, idempotent retry, and rejection of a second discount on previously linked treatments. All synthetic changes were rolled back. The rehearsal container was stopped after verification and remains isolated for inspection.

## Production postflight

- New RPC and all four columns present.
- All four relevant CHECK constraints validated.
- Discount reversal guard enabled; payment RLS remains enabled.
- RPC execute granted to anon/authenticated as required by the existing request-context authorization model, not to PUBLIC.
- An unauthenticated invocation under role `anon` was rejected with insufficient privilege; test transaction rolled back.
- RPC owner `supabase_admin`, SECURITY DEFINER, fixed search path `pg_catalog, public, pg_temp`.
- Invalid cash allocations: **0**.
- Inconsistent new collection-discount rows: **0**.
- Payment count **4,160**, treatment count **10,913**, patient count **3,423**, collection-discount payment count **0**.
- Before/after row counts and aggregate patient balances, treatment costs/discounts, payment amounts/cleared amounts, and allocation amounts were identical.
- Production database healthy; REST and database containers stayed running.

## Migration tracking and deployment

Production did not have `supabase_migrations.schema_migrations`. This was an explicit SQL rollout, consistent with existing server practice; no fabricated CLI history was created. Before a future CLI `db push`, baseline/reconcile the full production history and mark this timestamp applied only after checking its deployed schema. Do not blindly replay this migration: its function/trigger creation is intentionally one-time.

The frontend changes still need the normal code review/commit/push/deploy process. No real UI/printer smoke test was performed against production. Discounted correction/void restrictions and current-batch eligibility are documented in `D:\DentalCloud My Dentist Version\dentalcloud\docs\production\collection-treatment-discounts.md`.