# Collection-time treatment discounts

## Rollout

**December 12, 2026 production status:** the migration below is already installed on MyDentist production. Do not replay it or run CLI `db push` without reconciling migration history. See `D:\DentalCloud My Dentist Version\dentalcloud\docs\production\COLLECTION_DISCOUNT_PRODUCTION_RESULT_20261212.md`. Steps 1–2 apply to a new environment only; the production next step is the reviewed frontend deployment followed by UI/printer smoke tests.

1. Back up the database and rehearse on a staging copy with the existing migration history applied.
2. Apply `D:\DentalCloud My Dentist Version\dentalcloud\supabase\migrations\20261212000000_collection_treatment_discounts.sql` using the normal migration process **before** deploying the new frontend.
3. Deploy the frontend. Without the migration, discounted submissions stop with an installation error; they do not fall back to charging the undiscounted amount.
4. Check a fixed discount, percentage discount, partial payment, split payment and 100% discount. Print and reprint each receipt in the clinic's configured sizes.

## Accounting behavior

- Overall discounts are entered in **Collect Payment**, not Confirm Treatment Charge. They apply to the current treatment batch, after any explicit line-price overrides.
- Medicines, previous account debt and service fees are not discounted. Previously linked/paid treatments are rejected to avoid repricing historical payments.
- The transaction locks the patient and treatment rows, verifies the discount against current prices and balance, adjusts treatment prices proportionally, and posts payment and its receipt snapshot atomically.
- Original standard treatment charges and total treatment discounts remain stored. Cash received and allocations contain only actual money; existing cash-based commission and MLS calculations do not receive fictitious discount revenue.
- A full-account discount can produce a zero-cash payment receipt with no allocations. Such receipts use the existing MIXED database header to avoid inventing a cash payment method; no money was collected.
- The receipt includes authoritative discounted treatment lines, its receipt number, and the actual resulting balance. A separate stored request fingerprint prevents a retry from discounting twice even after receipt normalization/finalization.
- Explicit per-line FOC/custom treatment charges remain available and are still immediate. Use the collection discount for discounts that require a payment slip.
- Current batch eligibility is held in the open application's treatment batch, not reconstructed from all historical debt after a page reload. Reopening the browser can leave those charges as previous balance; do not promise retrospective collection discounts for that workflow.

## Deliberate safety restrictions

Discounted payment corrections and duplicate-payment voids are blocked by a database trigger. Those older operations reverse cash only and cannot safely undo treatment repricing. They remain unchanged for ordinary payments. A discounted reversal requires an audited treatment-price reconciliation; do not bypass the guard with ad-hoc cash corrections.

Payment-bound MLS inputs cannot be posted in the same discounted API request. Record MLS after payment through the existing cost editor; normal limits based on cash collected continue to apply. A zero-cash receipt cannot fund MLS costs.

This migration does not rewrite historical treatments that were already discounted to zero. Review those records separately rather than recreating debt automatically.

## Local regression checks

From `D:\DentalCloud My Dentist Version\dentalcloud`:

```powershell
npx vitest run utils/collectionDiscount.test.ts services/api.finance.processPayment.test.ts components/Receipt.balancePayment.test.tsx
npx tsc --noEmit
npm run build
& 'D:\DentalCloud My Dentist Version\dentalcloud\test\run-collection-discount-postgres.ps1'
```

The PostgreSQL runner creates a new temporary loopback-only cluster, with minimal schema/auth fixtures and the existing v2 payment functions, and applies the real new migration. It never connects to production. It checks balance/price conservation, partial and split cash allocation, 100% discount receipts, retries, stale previews and unsafe correction rejection. Temporary cluster files are retained for inspection; the server is stopped on completion.