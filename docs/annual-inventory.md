# Annual inventory operations

## Phase 1 — Architecture

The application uses MongoDB. Annual records share the existing collections and carry an `inventory_year`. Inventory year metadata, reconciliation decisions and migration exceptions live in `inventory_years`, `inventory_reconciliations` and `inventory_year_review`. Existing IDs and request links remain unchanged. Tool identity uses an asset ID, then a serial number, then a preserved record identity. Names alone are never used to match assets.

## Phase 2 — Migration

Run `npm run inventory:year-migrate` for a read-only count. Review the database connection and take a verified backup before running `npm run inventory:year-migrate -- --apply`. Apply tags records with reliable MongoDB date timestamps, records unresolved dates for review, and creates indexes. It does not reset or delete inventory. The migration is repeatable. Untimestamped records need manual review before they can appear in an annual view.

Rollback requires a reviewed backup or removal of only `inventory_year` and `inventory_year_migration` from documents explicitly tagged with `inventory_year_migration: "v1"`. Check for subsequent changes and linked transactions first. Do not remove annual metadata or identities created after deployment without a separate reconciliation plan.

## Phase 3 — Annual transition

`COMPANY_TIMEZONE` is an IANA timezone, defaulting to `Africa/Lagos`. Set it consistently across deployments and migration environments. The Vercel cron calls the transition daily and authenticated inventory reads also initialize the year. A pending transition is retried after interruption. Year IDs and report IDs are deterministic. Configure `CRON_SECRET` in Vercel for the cron authorization header. The first request after downtime catches up to the current year.

## Phase 4 — Inventory and requests

Inventory and request APIs scope reads to the selected year. Historical requests retain their original references. An administrator can reissue a pending historical outgoing request after carrying verified stock forward. Cross-year returns reference the original dispatch and require a linked active-year record before approval. Third-party stock remains in its own collections.

## Phase 5 — Reconciliation

The Annual Reconciliation page compares records, flags unmatched identities, duplicate identifiers, changed fields and outstanding transactions. Review decisions and reasons are stored separately from inventory. Reviewed counts include verified, resolved and dismissed discrepancies. An unregistered record requires physical verification and does not establish loss.

## Phase 6 — Carry-forward

Administrators can select historical records individually or in batches, review quantities and details, and provide a reason. Carry-forward creates linked records in the active year. Historical records remain intact. Unique identity indexes require the migration's apply step. Verify physical stock and work orders before reissuing or returning equipment.

## Phase 7 — Reports

The inventory page shows year-specific statistics and exports the filtered inventory as an Excel-compatible workbook. Reconciliation provides year comparisons, progress, Excel export and a printable report that can be saved as PDF. Closing reports can be generated and approved by a super administrator.

## Phase 8 — Deployment and validation

Existing application roles govern access. Super administrators control historical corrections and closing approval. Administrators manage carry-forward and reconciliation. Operators retain their existing restricted visibility. Configure `MONGODB_URI`, `JWT_SECRET`, `COMPANY_TIMEZONE` and `CRON_SECRET` in the deployment environment. MongoDB transactions require a replica set or compatible hosted deployment.

Run `npm run build -- --webpack` and `npm run test -- --run src/__tests__/inventoryYear.test.ts src/__tests__/annualInventoryIdentity.test.ts`. Before production rollout, validate against a restored database in an isolated environment. Exercise year boundaries, the migration dry run and apply, duplicate carry-forward, historical permissions, outstanding returns, notification delivery, and year-end approval. No production migration is run by the application build.
