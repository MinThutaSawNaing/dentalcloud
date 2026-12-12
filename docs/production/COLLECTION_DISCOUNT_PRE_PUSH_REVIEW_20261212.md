# Collection discount pre-push review — December 12, 2026

## Scope

Solo review of working-tree changes against HEAD, including new untracked feature files, the rollout/result documents, the already-applied migration, and downstream receipt, commission allocation, treatment undo, payment correction and duplicate-void code. No push, commit, production connection, or production mutation was performed during this review. Nothing is staged.

## Findings addressed locally

- Split-payment controls initialized and rebalanced from the stored pre-discount tender amount rather than the displayed cash amount. They now use the discounted cash amount. The new wiring regression failed before the fix. Odd-cent initial splits now assign the rounding remainder to the second method.
- Discount preview rounding could disagree with PostgreSQL at decimal half-cent boundaries (for example, 50% of 0.29). Added rounding tolerance and regression coverage. Positive discounts rounded to zero are rejected explicitly.
- API requests with a positive discount value but no positive expected discount could silently enter the ordinary payment path. These inconsistent requests now fail before any RPC.
- Defensive receipt hardening: authoritative zero amounts use nullish rather than truthy fallback, and snapshot balances remain authoritative for zero-cash receipts. A4/80mm rendering tests with conflicting fallback props pass; those templates already used snapshot amounts, so this was hardening rather than a reproduced wrong printed amount.
- Rollout documentation now prominently states that the migration is already installed and must not be replayed blindly.

## Validation on the final code

- Vitest: **176 files / 1,172 tests passed**, exit 0.
- TypeScript: `npx tsc --noEmit`, exit 0.
- Vite production build: passed, exit 0. Warnings remain for large chunks and mixed dynamic/static imports; these are not build failures.
- Isolated PostgreSQL runner: passed, exit 0; temporary cluster shut down. Expanded coverage verifies old-debt/service-fee conservation, rejection of zero-cash settlement with old debt, and discounted payment deletion rejection, alongside fixed/percentage discounts, splits, partials, zero-cash receipts, retries and rollback on stale previews.
- `git diff --check`: passed.
- Migration SHA-256 remains `d3f683860cae0856c54f423e978d3d633110760cbf76ca26713396520e92de1e`, matching the recorded production deployment. The deployed migration was not edited.

## Release caveats

- Actual browser interaction, clinic printer output and live multi-user contention were not tested in this review. App wiring tests are source checks, not browser end-to-end tests. Perform staging UI/print smoke testing before deploying.
- Current treatment-batch eligibility is held in application memory. After a browser reload, charges can appear as previous balance and are not automatically reconstructed as a discountable batch.
- Discounted cash corrections/duplicate voids remain intentionally blocked. These require audited reconciliation of both treatment prices and cash.
- Commission recalculation remains a client follow-up after the payment RPC, not part of its SQL transaction. A network/permission failure at that stage can report an error after payment committed; retain the same submission key on retry and verify payment history before starting a new collection.
- No claim of zero production bugs is made. Automated checks pass; the remaining release gate is the real browser/printer smoke test and acceptance of the documented workflow restrictions.