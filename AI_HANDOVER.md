# Shop-POS: AI handover and continuation guide

Prepared: **12 December 2026**, Asia/Colombo.

Follow-up added **14 December 2026**: server-synchronized shop time, migration 092 and clock regression tests. See section 17; these changes are local pending owner deployment. The original baseline below remains a record of the 12 December checkout.

Follow-up added **16 December 2026**: product search relevance, migration 093 and PostgreSQL search regression checks. See section 18. The migration is prepared locally for the owner to run in Retail Supabase.

Later follow-up **16 December 2026**: corrected 093 for restricted Supabase parameter permissions and prepared customer/supplier running history balances, migration 094 and read-only balance audits. See section 19. The PC Nation live discrepancy has not yet been resolved; do not represent it as fixed.

**Resolved opening-balance investigation, 16 December 2026:** all 16 reported differences exactly match opening balances previously supplied by the owner. Section 20 records the evidence and the replacement history calculation (095). PC Nation's stored LKR 26,250 is correct. Do not reset any of these balances.

This is a portable guide to the existing Retail POS project. Paths below are relative to the repository root unless stated otherwise. Read this document together with the actual source and SQL; it is a dated handover, not proof of the current production deployment.

## 1. Prompt to give the next AI

Copy this prompt when starting a new chat with access to the project:

> You are continuing my existing Shop-POS project. Read `AI_HANDOVER.md`, inspect the current Git status and any applicable `AGENTS.md` files, and verify the relevant source before changing anything. Preserve my existing work and business rules. Work locally, run appropriate checks, and give me the exact SQL/deployment steps and Git commands so I can publish the changes myself. Do not assume SQL files have already been run in production. The known shop-PC JWT/session problem has been investigated but not fixed. My next task is: [describe the requested change].

Give the AI the source repository as well as this file. This guide alone cannot replace the application code, database functions, or external service configuration.

## 2. Verified starting point

| Item | Handover baseline |
| --- | --- |
| Current local folder | `C:\Users\abdul\Documents\Shop-POS` |
| Branch | `main` |
| Source commit | `faff984` — Add cashflow period balances and preserve history when viewing documents |
| Tracking status when inspected | `main` matched the locally recorded `origin/main`; no remote fetch/deployment audit was performed |
| Highest Retail SQL number | `091_cashflow_deletion_and_account_ledger.sql` |
| Environment | Windows / PowerShell; business timezone Asia/Colombo; currency LKR |
| Local Node version checked | `v24.19.0` |
| Installed Vite engine requirement | `^20.19.0` or `>=22.12.0` |
| Production build | `npm run build` checked during handover |
| Tests | 25 ordinary Node tests plus the disposable SQL integration suite; **35 reported checks passed** together |

The source commit above precedes this handover document. Always inspect the current checkout rather than assuming the repository still has this exact state.

At the start of this task the only untracked item reported was `supabase/maintenance/`. It predates the handover and was not investigated or changed. Preserve it; do not treat it as an approved migration or run its scripts automatically.

The deployed frontend version, live Supabase schema, actual Edge Function deployments, session settings, and secret values were **not** audited during this handover. Files existing in Git do not establish that they have been deployed.

## 3. What the project is

This is a working computer-shop management application, covering:

- Retail POS: multiple bills, sales, internal sale drafts, quotations, returns/exchanges, discounts, mixed payments and customer credit.
- Product/category management, stock, purchase documents, stock in transit and arrival, PC assemblies, stock adjustments and stock-condition transfers.
- Customers and suppliers, shared customer/supplier roles, balance settlements, profile codes and thermal labels.
- Delivery Orders with COD and prepaid workflows; public-store Online Order requests are a separate workflow.
- Repair jobs, job receipts, warranty registration and claims.
- Cashflow, payment accounts, transfers, daily registers and cheque references.
- Financial reports and administrator-only double-entry accounting features.
- Staff PIN access, trusted browsers, explicit permissions, settings, backups and restore/reset workflows.
- A public storefront and separate store administration screens.
- A Gemini-backed Tech Assistant, bounded conversation history and an administrator-reviewed POS handbook/supplier knowledge store.
- A durable bridge between this Retail project and a separate Wholesale POS project.

This repository is the **Retail** application. The Wholesale system is an external dependency with its own database and bridge endpoint.

## 4. Setup on another machine

### Files and configuration to bring

Bring the Git repository, including source, public assets, tests, numbered Retail SQL files and Edge Function source. Obtain actual environment values through the owner's private configuration process.

The frontend template is `.env.example`:

```dotenv
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key
```

Create `.env` from that template and supply the correct **Retail** project values. `VITE_*` values are bundled into browser code; they must never contain a Supabase service-role key, bridge shared secret, or Gemini secret.

`.env`, `node_modules/`, `dist/`, `tmp/`, `.pnpm-store/`, `.vite/`, logs, and `supabase/.temp/` are ignored by Git. Do not assume a fresh clone contains them.

### Install and run

`package.json` declares `pnpm@11.16.0`. Both `pnpm-lock.yaml` and `package-lock.json` exist. Preserve the established lockfiles and avoid incidental dependency upgrades or switching dependency managers as part of an unrelated fix.

For a pnpm-based checkout:

```powershell
pnpm install --frozen-lockfile
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Fill in .env privately before running the app.
pnpm dev
```

For an environment continuing the existing npm workflow:

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Fill in .env privately before running the app.
npm run dev
```

If `.env` already exists, keep it rather than overwriting it with the template. Existing development checks in this chat used `npm run build` and `node --test`; there is no `test` script in `package.json`.

Useful commands from the repository root:

```powershell
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
npm run build
npm run preview
node --test tests/*.test.mjs
git diff --check
```

There is no conventional application server to start separately: the browser app uses Supabase, PostgreSQL functions and Supabase Edge Functions.

### Access and routes

- `/` is the POS application.
- `/store` is the public storefront.
- `/store/admin` is store administration, using the owner-linked administrator email login.
- Daily POS operators unlock a trusted browser using their staff PIN.
- React page navigation inside the POS is primarily controlled by `activePage` state in `PosApplication`, rather than a router library.

### Unrelated files

The repository includes unrelated personal-document artifacts under `output/pdf/` and `output/tex/`. They are not POS runtime dependencies. Review what is being shared when transferring the project, and do not edit or delete these artifacts as part of POS work.

Some earlier messages in this chat concerned UT Interaction, PKU and PersonPath2 datasets for a different research project. Those are not a Shop-POS feature backlog. Temporary dataset/preview helpers in `tmp/` are not application dependencies.

## 5. Architecture and source map

### Runtime stack

- React + React DOM, Vite and plain CSS; JavaScript/JSX frontend.
- `@supabase/supabase-js` for authentication, reads, RPCs, storage and realtime.
- PostgreSQL schema/functions/triggers maintained as numbered SQL scripts in `supabase/sql/`.
- Deno/TypeScript Supabase Edge Functions for external services and privileged coordination.
- `jspdf` and `jspdf-autotable` for generated PDFs; `xlsx` for spreadsheet imports/exports.
- Cloudflare Wrangler configuration for serving the built static SPA.

Several dependencies use `latest` in the manifest. The lockfiles matter for reproducibility. Do not casually refresh all packages while implementing a business change.

### Important files

| File or folder | Purpose |
| --- | --- |
| `src/main.jsx` | React entry point and global CSS import |
| `src/App.jsx` | Main application, most screens, forms, business coordinators, document preview and many printing helpers |
| `src/styles.css` | Shared dark POS UI; large file with historical version sections and later overrides |
| `src/Storefront.jsx` | Public store and Store Admin |
| `src/storefront.css` | Storefront styling |
| `src/lib/supabaseClient.js` | Shared Supabase client; persisted sessions and automatic refresh enabled |
| `src/lib/useCatalogSearch.js` | Debounced server catalog search, complete-query keys, cancellation and stale-result protection |
| `src/lib/catalogSearch.js` | Search arguments, latest-request helper and local customer matching |
| `src/lib/cashflowLedger.js` | Manual cashflow type predicate, zero-based period ledger and Sri Lanka month grouping |
| `src/lib/saleCostSnapshots.js` | Refresh posting costs without rewriting historical sales costs |
| `src/lib/reportPaymentAllocation.js` | Invoice-date payment allocation and balance/credit handling |
| `src/lib/balancePaymentReport.js` | Later customer/supplier settlement reporting |
| `src/lib/profitMarginReport.js` | Sales cost, return and profit reporting helpers |
| `src/lib/reportPdf.js` | General report PDF support |
| `src/lib/partyTransactionHistoryPdf.js` | Customer/supplier transaction-history PDFs |
| `src/components/CustomerPicker.jsx` | Inline customer textbox with compact dropdown and paginated directory loading |
| `src/components/SearchStatus.jsx` | Search feedback and similar-match indicators |
| `src/components/SavingOverlay.jsx` | Shared blocking saving feedback for document forms |
| `src/components/PosSaveDialog.jsx` | Persistent, matching-size saving-to-receipt-options dialog for POS |
| `src/components/PaymentAccountLedger.jsx` | Account-history table, all-time balance-after column, month headings and permitted actions |
| `supabase/sql/` | Retail SQL history; later scripts can replace functions introduced much earlier |
| `supabase/functions/retail-wholesale-bridge/index.ts` | Retail coordinator for the external Wholesale system |
| `supabase/functions/tech-assistant/index.ts` | Gemini assistant and approved application context/tools |
| `supabase/functions/track-slpost/index.ts` | Delivery tracking integration |
| `tests/` | Node regression tests and optional local PostgreSQL integration checks |
| `public/` | Logos and other static assets |
| `wrangler.jsonc` | Cloudflare static SPA assets configuration |
| `README.md` | Feature/migration/deployment notes accumulated over time |

`src/App.jsx` is roughly 14,000 lines at this baseline. Search for a function/component name rather than relying on fixed line numbers.

### Screens and useful symbols in App.jsx

| Area | Search for |
| --- | --- |
| Authentication and trusted browser | `PosApplication`, `AuthScreen`, `PosSecurityGate`, `loadSecurityState` |
| Permissions | `STAFF_PERMISSION_GROUPS`, `staffCan`, local screen `can(...)` helpers |
| POS | `POSScreen`, `saveInvoice`, `setCustomer`, `savedInvoiceReceipt` |
| Dashboard | `Dashboard` |
| Documents | `DocumentsPage`, `deleteSelectedDocument`, `canDeleteSelected`, `DocumentHeaderEditor` |
| Purchases and arrival | `PurchaseDocumentForm`, `TransitArrivalModal` |
| Quotations/reservations | `QuotationDocumentForm` |
| Party payment correction | `PartyPaymentEditForm` |
| Jobs | `JobsPage`, `JobDocumentForm` |
| Delivery Orders | `CodOrdersPage`, `CodOrderForm` — internal symbols still use the older COD name |
| Products and categories | `ProductsPage`, `CategoryTree`, `DocumentProductTree` |
| Assemblies | `AssembliesManager` |
| Inventory | `InventoryDocumentsPage`, `StockPage`, `StockAdjustmentForm`, `StockConditionTransferForm`, `ConsignmentDocumentForm` |
| Party profiles | `CustomersSuppliersPage`, `QuickCustomerModal` |
| Cashflow | `CashflowPage`, `loadEntries`, `loadPaymentAccountHistory`, `deleteCashflowMovement` |
| Source-document overlay | `DocumentPreviewModal` |
| Warranty | `WarrantyPage` |
| Reports | `ReportsPage`, `ReportResultTable` |
| Online order requests | `OnlineOrdersPage` |
| Accounting | `AccountingPage` |
| Settings | `SettingsPage`, `UsersSecurityPage`, `PaymentTypesPage`, `MyCompanyPage`, `BackupsPage` |
| Assistant configuration | `TechAssistantPage`, `AssistantSettingsPage` |
| Printing/sharing | `downloadAccountingDocumentPdf`, `printAccountingDocument`, `shareAccountingDocumentOnWhatsApp`, `createCashflowReportPdf` |

React StrictMode is intentionally absent from `src/main.jsx`; its comment records historical development double-mount/document-number consumption problems. Do not re-enable it as an incidental cleanup without first making affected operations safe.

## 6. Database and migration workflow

### Source of truth

The live database is not recreated by starting Vite. Frontend source and SQL deployment are separate deliverables.

The convention in this project is for the owner to run the relevant numbered SQL file in the **Retail Supabase SQL Editor**, then deploy the frontend and any changed Edge Function separately.

Before a database change:

1. Identify the correct project: Retail versus Wholesale.
2. Establish which migrations are actually installed; the existence of a Git file is insufficient.
3. Search the entire SQL directory for the most recent definition of each affected function/trigger.
4. Preserve later permissions, accounting, register, reservation and Wholesale guards when replacing an older function.
5. Add a new numbered migration for an actual schema/function change, after checking the latest number in the current checkout.
6. Supply the owner with the exact migration and deployment requirements.

At this snapshot the next unused number would be 092, but re-check before creating a file.

Do not run every historical script over an existing database as a generic repair. Many use `create or replace function` and can restore older business behavior. Some migrations also perform data updates or repairs. Script 038 is not a general fix for an expired JWT.

There are numbering gaps and some `no_sql_needed` files. They are part of the repository's incremental history, not missing files to invent. Read file headers and dependencies.

Function suffixes indicate where an API originated, not necessarily its current implementation. Examples: a function ending `_v38` can be replaced by a much later migration, and invoice correction APIs introduced as `_v83` can be redefined in migration 088.

### Migration landmarks

| SQL | Main purpose / continuation relevance |
| --- | --- |
| 001–004 | Base schema, product/stock structure and nested categories |
| 006–020, 024 | Inventory documents, numbering, edits, split payments, balances and POS save-time numbering |
| 027–028 | PC assemblies and line/discount allocation |
| 029 | Manual cashflow and customer/supplier payment documents; source-document linkage |
| 030–037 | Branding/printing, backups, jobs, inventory/COD deletion, warranties, returns and non-stock products |
| 038–039 | Trusted devices, staff PINs/permissions, operator sessions and admin-list ambiguity fix |
| 040–043 | Realtime, application settings, double-entry accounting, cash/bank accounts and transfers |
| 044–051, 054, 059–060 | Assistant permissions, memory, business read access, search relevance and exact POS workflow handbook |
| 046–047, 049 | Storefront, public order requests and category synchronization |
| 050, 062–063 | Reset/import updates, party deletion, review-sale reservations and related rules |
| 052–053, 055 | Party profile codes and labels; later two-letter prefix format supersedes earlier formats |
| 056 | Daily registers, cheque information and minimum-profit setting |
| 057–058 | Unconfirmed sales/job documents and reliable staff attribution |
| 061, 086 | Shared customer/supplier profile roles and supplier-link consistency |
| 064, 079 | Quantity-only stock adjustments and controlled reversal/deletion |
| 065, 069–071 | Payment cashflow settings, all-account balances and preserving opted-out account movements |
| 066 | COD/prepaid Delivery Order workflows |
| 067–068 | Permission-controlled finalized invoice correction/deletion and reversal |
| 072 | Purchase-edit validation against final stock state |
| 073 | Random five-character repair-job codes |
| 074 | Stock conditions, reservations, consignment, POS saves and Dashboard updates |
| 075 | Customer/supplier payment correction with reversal/reapplication |
| 076 | Retail/Wholesale bridge foundation and outbox |
| 077 | Earlier rounded automatic pricing and empty-bill customer reset; pricing is superseded by 089 |
| 078 | Payment layout and walk-in refund behavior |
| 080–081 | Bridge digest/schema and Wholesale sale edit/cancellation support |
| 082–083 | Transit arrival, component credit and invoice/buyback/date corrections |
| 084 | Pending Wholesale transfer cancellation |
| 085 | Transfers between all eligible paid payment accounts, including operational-cashflow-excluded accounts |
| 087 | Retail/Wholesale returns |
| 088 | Durable replacement of invoices whose Wholesale Catalog items/quantities change |
| 089 | Fixed selling prices across automatic cost changes, with minimum-margin protection |
| 090 | Indexed intelligent product search and customer-search RPC introduced at that time |
| 091 | Manual cashflow deletion permission and server-calculated payment-account history balances |

For the exact filenames available at handover, see the appendix.

### Database patterns worth preserving

- Business mutations frequently live in transactionally coordinated RPCs, with triggers maintaining accounting, balances, stock, register totals and staff attribution.
- UI permissions must agree with backend permissions. Hiding a button alone is not authorization.
- Do not delete individual cashflow rows to correct a sale/purchase payment; use the supported source-document correction/reversal path.
- A sale correction must retain its visible number and the intended creator attribution, while reversing/reapplying dependent effects safely.
- Maintain `search_path`, explicit execute grants/revokes, active-staff checks and existing service-role/restore pathways when editing security-definer functions.
- Existing legacy paths are not uniformly atomic. For example, the quotation edit path currently updates a document header and replaces items through separate requests. Treat hardening such a path as explicit work rather than assuming every form already uses one transaction.

## 7. Business rules that must survive future changes

### Sales, payments, balances and costs

- Customer credit/balance application is not new cash and is not a sales discount.
- `is_paid_method` distinguishes money payments from credit/unpaid activity; `affects_cashflow` controls operational cashflow inclusion. These flags are not interchangeable.
- Opting a paid method out of operational Cashflow does not erase its payment-account movements or make its account balance stop tracking money.
- Transfers move money between accounts; they are not revenue/expense. Combined movements cancel when both sides are included, while each account changes individually.
- Returns/refunds, negative sale totals, exact walk-in refunds and exchanges have dedicated rules. Do not require a named party where an existing exact-settlement walk-in path deliberately permits one.
- Posted sales retain cost snapshots. Later changes to product average cost must not rewrite historical sale profit. Returns must use the intended original cost basis.
- Later customer/supplier settlements must not be double-counted as the original invoice's payment collection.
- Checkout minimum-profit validation must consider effective line prices after discounts, not just the visible list price.

### Selling prices after cost changes

Current desired behavior is migration 089, not the older markup-preservation rule:

1. Purchases/receipts/reversals still update average cost.
2. Shop-owned inventory's existing selling price stays fixed when it satisfies average cost plus **Settings → Minimum profit over cost**.
3. Default protection is 5%; 0% still protects break-even cost.
4. If the price falls below the protected minimum, increase it to the next qualifying LKR 50 increment.
5. Automatic repricing must not lower a selling price.
6. Base the check on final transaction cost so an intermediate purchase-edit reversal does not inflate the price.
7. Explicit manual price/markup edits, Wholesale Catalog pricing, consignment pricing and restore pathways have their own behavior; preserve it.

### Stock and document workflows

- Stock adjustments change quantities at existing valuation; they are not a reason to reprice products or manufacture cashflow.
- Reservation/review-sale/COD stock reservations must be respected. Final stock validation must not consume already-reserved units.
- A valid purchase edit can transiently reverse old quantities inside its transaction; validation is against the intended final state.
- Stock Condition Transfer moves quantities between Sellable, Damaged and Checking without creating cashflow or changing cost.
- Consignment belongs to the supplier/owner until sold; owner payout becomes sale-time cost and gross profit is the shop commission.
- Shared internal sale drafts reserve stock while awaiting review; they do not post ordinary payment/cashflow/accounting effects until confirmation.
- Customer-facing PDFs for internal-review sales deliberately look like ordinary Sales Invoices. Preserve that distinction between internal workflow and customer output.
- Public storefront checkout creates an Online Order request; it does not by itself charge, sell, reserve stock or create cashflow.
- Delivery Orders have distinct COD and prepaid conversion/settlement behavior; inspect the current RPCs before changing either.

## 8. Cashflow: two different balances

These recently requested behaviors are intentional and must not be conflated.

### Main Cashflow table: Period balance

- Single **Payment / account** column: prefer current `payment_methods.name`, with historical `account_name` as fallback.
- **Period balance** starts at zero for the selected date range and selected payment/account.
- It is period movement, not the account's real opening balance or all-time money balance.
- It adds `cash_in`, subtracts `cash_out`, and leaves `non_cash` unchanged.
- Include applicable transfer movements. Exclude operationally opted-out paid movements consistently with the main table's scope.
- Compute before search, direction and document-type filters hide rows; narrowing the display must not rewrite the balance after a transaction.
- Rows remain newest first. Calculate backwards from the oldest supplied row, then preserve display order.
- `loadEntries` orders by `created_at DESC, id DESC` and fetches all pages in the chosen date range. The helper relies on this order.
- Use integer cents in `buildPeriodCashflowLedger` to avoid accumulating floating-point money drift.
- Summary cards above the table continue to represent the complete selected period and have their existing exclusion of internal transfers from external cashflow totals.

The main table uses posting timestamps. Its PDF generator remains a separate presentation path; it was not expanded with the new Period balance column in the latest change.

### Payment-account popup: all-time balance after each transaction

- Account cards open history with the account's current all-time balance.
- `get_payment_account_history_v91` calculates each `balance_after` over full account history **before** limiting the returned page.
- Frontend requests 250 rows at a time; the RPC accepts up to 500. Older rows load through **Load older transactions**.
- A partial page must never reset its first balance to zero.
- Preserve the stable effective transaction-date, posting-timestamp and ID ordering. Account-transfer history uses its entered transfer date; other entries use posting time.
- Month headings use **Asia/Colombo** and are dark, labeled dividers.
- Credit-type payment accounts show cumulative credit activity, not a pretend cash balance.
- Request cancellation/current-account checks prevent an older response from replacing another account's history.
- **View** opens `DocumentPreviewModal` above the still-mounted history. Closing only the document must retain loaded history rows and its exact scroll position. Do not clear `selectedPaymentAccount` when opening that preview.

### Manual cashflow deletion

- Supported standalone document types: `expense`, `other_income`, `account_transfer`.
- Administrators have permission automatically under the existing role model.
- Staff require both `manage_cashflow` and `delete_cashflow_documents`.
- Settings label: **Finance → Delete manual inflows, outflows and account transfers**.
- Backend `delete_manual_cashflow_document_v91` and its assertion enforce permission and dependency checks. Migration 091 also updates the document-audit trigger so ordinary direct document deletion cannot bypass the cashflow rule.
- Delete the complete manual source document atomically, including both sides of a transfer, journal effects and register recalculation.
- Sale/purchase/party-payment source documents and linked stock/business records are protected from this manual deletion pathway.
- Keep permissions explicit; running 091 does not grant deletion to existing staff or delete old transactions.

## 9. POS UI expectations and recent changes

The owner prefers a practical, compact, dark desktop/mobile interface. Visual polish should not add delay to business operations.

### Customer search

- Keep the actual visible textbox; mobile users need a usable input and keyboard.
- Results are a compact dropdown under the textbox, not a small modal or large tiles taking over the workspace.
- Empty query shows alphabetical customers, with a Walk-in option first.
- Filter immediately on each letter; support names, phone normalization, party codes and existing address matching.
- The directory is read in 500-row pages, beyond the initial POS 500-customer batch and the old customer RPC's 80-row cap.
- The current picker uses that loaded directory for local matching; do not assume it still performs one customer RPC per keystroke.
- Arrow keys, Enter, Escape, outside dismissal and clicking again after Escape must work.
- Enter on no matches must not silently switch the bill to Walk-in.
- Return the full selected customer object to preserve balance fields and make customers beyond the initial batch usable.
- The dropdown is portaled to `document.body`, positioned against the input and adjusted for viewport/keyboard/scroll changes.

### Product search

- Search is debounced and uses indexed `search_catalog_v90`.
- Keep the entire query/scope/filter combination in the request key.
- Ignore/cancel stale responses, including refreshes made while the user changes category or query.
- Exact item code/barcode and numeric specifications matter. Typo suggestions must not swap a different capacity, wattage, pin count or other important numeric requirement.
- Preserve the separation of Retail, Wholesale Catalog and consignment scopes.

### Saving and receipt actions

- Generic document forms use `SavingOverlay`.
- POS uses `PosSaveDialog`: one persistent dark frame with the same responsive dimensions during saving and after success.
- Spinner fades out; saved message/actions fade in with a small checkmark animation. Do not add an artificial delay or change the underlying save logic to make the animation visible.
- Keep Print A5, Save PDF, WhatsApp and Continue to New Sale behavior.
- Hide/block success actions until saving finishes, retain reduced-motion support, and allow internal scrolling on short screens.
- Portals avoid being clipped/scaled by the desktop workspace's CSS zoom and mobile scroll containers. Inspect existing stacking contexts before moving modal/dropdown markup.

## 10. Authentication and the unresolved shop-PC issue

### Existing authentication model

1. An owner-linked email/password Supabase login authorizes a browser.
2. Trusted-device identity uses a random browser-local token; the database stores the corresponding hash.
3. An active staff member unlocks the POS with a four-digit PIN.
4. Operator-session rows tie active staff to the Supabase authentication session and trusted device.
5. Inactivity locks the staff session; the underlying trusted email session normally persists.
6. Backend permission helpers such as `current_pos_staff_id_v38` and `has_pos_permission_v38` enforce current access.

Administrator accounts have all permissions under the existing role model. Staff permissions are explicit booleans; sensitive new permissions should remain false unless granted. Owner authorization and ordinary staff PIN access are different concepts.

`src/lib/supabaseClient.js` already sets `persistSession: true` and `autoRefreshToken: true`. Existing app sign-out calls use local scope.

### Reported problem — investigated, not implemented as a fix

The owner reports recurring JWT/login failure on the shop PC while the owner's laptop and phone work. The screen also says to run migrations 038 and 039.

Confirmed from current source:

- `loadSecurityState` appends **"Run Supabase migrations 038 and 039"** to every failed `get_pos_security_state_v38` request, even authentication/network failures. The message does not diagnose a missing migration.
- The effect that reloads security state depends on `session?.user?.id`, so a token refresh for the same user does not by itself retry a failed check or clear that screen.
- An incorrect staff PIN has a separate error path; a JWT message alone does not establish staff misconduct.

Still unknown:

- The exact JWT/refresh-token error text from the shop PC.
- Whether it follows idle/sleep, a restart, loss of connectivity, browser-profile changes or active use.
- Whether all devices are using the same deployed URL/project/build.
- Browser storage/clock/session settings and the relevant server logs.

No authentication code or security SQL was changed in response to this report. Do not present session recovery as already fixed. A future fix should classify the actual error, preserve authorization, avoid stale/racing requests, and handle recoverable session refresh without blindly telling the owner to rerun old migrations. Invalid/revoked sessions still require proper login; do not bypass them.

### Other useful historical context

The quotation edit error about `documents.payment_method_name` was a payload/schema-boundary issue to investigate, not proof that a new database column was needed. The current quotation header is explicitly constructed with persisted fields and uses `payment_method_id`; display-only `payment_method_name` appears legitimately in receipt objects and payment payloads elsewhere. Verify the exact write before adding a column or sending a whole enriched document object to `.update()`.

## 11. Wholesale bridge and external functions

### Retail/Wholesale coordination

The Retail coordinator is `supabase/functions/retail-wholesale-bridge/index.ts`. Its source specifies the external Wholesale `retail-bridge` endpoint. Verify that target before changing environments; do not assume a new Retail project automatically has a matching Wholesale deployment.

The coordinator refreshes availability and posts idempotent Wholesale sales, linked Retail purchases and Retail invoices. Durable outbox/pending-transfer records allow recovery from partial cross-project completion.

Implemented actions include catalog refresh, checkout, retry, replacement, dismissal of eligible pending work, and cancellation; inspect the actual handler before using an action name.

Important constraints:

- Wholesale Catalog prices entered in Retail survive refresh/receiving.
- Availability/cost checks are server-authoritative.
- Corrections changing Wholesale items or quantities use the durable replacement flow from 088; do not replace this with uncoordinated browser deletes/reinserts.
- Retain idempotency keys across retries so a network failure does not post a second Wholesale sale.
- Keep linked-return, warranty, dependent-document and finalized-transfer guards.
- The Retail Edge Function receives the signed-in session. Existing instructions explicitly prohibit deploying this coordinator with `--no-verify-jwt`.

### Server-only configuration

| Function | Configuration names seen in source |
| --- | --- |
| `retail-wholesale-bridge` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RETAIL_BRIDGE_SHARED_SECRET` |
| `tech-assistant` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` |
| `track-slpost` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; external tracking target is defined in its source |

Keep these server secrets in the appropriate Supabase Edge Function environment. The standard Supabase-provided values and custom secrets are different setup concerns; verify which exist rather than copying credentials into frontend configuration.

The assistant source currently defaults to `gemini-3.5-flash` and a `gemini-3.5-flash-lite` fallback. These are code defaults, not a guarantee of current provider availability or pricing. Check the configured environment/provider before changing models.

Assistant business-data access has a separate permission. Preserve its read-only scope and the restrictions on business/contact data sent externally. Supplier knowledge and workflow handbook changes require the intended administrator review flow.

## 12. Deployment and publishing

Three independent deployment surfaces exist:

| Change | Usual delivery |
| --- | --- |
| React/CSS/local calculation/UI behavior | Build and deploy frontend |
| PostgreSQL schema/function/trigger change | Owner runs the new Retail SQL script, then any dependent frontend/function updates |
| Edge Function TypeScript or server integration logic | Deploy that specific function and verify server-only configuration |

The owner has repeatedly requested **commands to push the changes personally**. Established work has been implemented and tested locally, followed by exact staging/commit/push instructions. Do not assume an ordinary code-change request authorizes applying live SQL, altering secrets, deleting production records or deploying externally.

Example local validation and owner-run publishing commands:

```powershell
node --test tests/*.test.mjs
npm run build
git diff --check
git status --short
git add <only-the-files-for-this-change>
git commit -m "Describe the actual change"
git push origin main
```

Use actual explicit filenames in instructions to the owner. Avoid `git add .`, especially with the existing unrelated/untracked files.

`wrangler.jsonc` currently names `shop-posv2`, serves `./dist`, and sets SPA fallback through `not_found_handling: single-page-application`. The relationship between a Git push and any automatic Cloudflare deployment was not verified. Inspect the actual hosting setup before claiming a push has updated the live shop.

If a specifically authorized manual Cloudflare deployment is needed, the repository provides the Wrangler dependency/configuration; build first and verify the intended target before using `npx wrangler deploy`.

Typical owner-run Supabase deployment commands, using the correct target project:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_RETAIL_PROJECT_REF
npx supabase functions deploy retail-wholesale-bridge
# Deploy tech-assistant or track-slpost separately only when needed.
```

Use the actual deployment mechanism and authentication policy already established for each function. A frontend-only fix does not require replaying SQL or redeploying every function.

## 13. Testing and evidence

### Ordinary regression tests

```powershell
node --test tests/*.test.mjs
```

| Test file | Main protection |
| --- | --- |
| `catalogSearch.test.mjs` | Complete search scope/arguments, stale-request cancellation, customer matching |
| `saleCostSnapshots.test.mjs` | Posting-cost refresh and preservation of authoritative/original costs |
| `profitMarginReport.test.mjs` | Historical sale costs, distinct snapshots and original-cost returns |
| `reportPaymentAllocation.test.mjs` | Credit, unpaid amounts, refunds and payment allocations |
| `balancePaymentReport.test.mjs` | Later balance settlements rather than duplicate original invoice collections |
| `periodCashflowLedger.test.mjs` | Zero-based selected-period/account balances, credit, transfers, display filtering, integer cents and ordering |

At handover these report **25 passing tests**.

### Disposable PostgreSQL integration checks

```powershell
npm install --prefix tmp/cashflow-sql-check --no-save --package-lock=false @electric-sql/pglite
node --test tests/cashflowSql.integration.mjs
```

This temporary engine is deliberately installed under ignored `tmp/`, not added as an application dependency. A fresh clone must install it before running the integration file.

The suite uses `tests/fixtures/cashflowSchema.sql`, a disposable in-memory database, the actual 091 migration and selected real permission/register/accounting-trigger definitions from earlier SQL. It checks staff denial and explicit grant behavior, administrator deletion, transfer pairing, dependent-source protections, register/journal/cheque reversal, all-history balances with pagination, credit accounts, rerun safety and function execute privileges.

These checks report **10 checks including the parent test**. Combined with the ordinary suite, the command below reported **35 passed, 0 failed** during this handover:

```powershell
node --test tests/*.test.mjs tests/cashflowSql.integration.mjs
```

This is not a full production-schema, RLS, cross-project bridge, real-browser-authentication or deployed-Edge-Function audit. Use targeted additional verification for changes in those areas.

### Build and UI checks

`npm run build` is the production compilation check. The known Vite warning about chunks larger than 500 kB was present before this handover; it is not by itself a build failure.

Previous UI checks used isolated sample transports and the actual components/screens, with ignored fixtures under `tmp/`. They verified desktop/mobile customer dropdowns, saving/receipt geometry, running balances, permission-controlled actions and preserved history scrolling. These fixtures do not connect to or mutate the live shop database.

When relevant, manually verify:

- A narrow mobile screen and desktop layout, dark colors, table scrolling and modal layering.
- Fast typing, no matches, keyboard selection, switching account/query while a request is in flight.
- Saving failures as well as successful saves; success actions must not appear prematurely.
- Cashflow Today/Yesterday/custom ranges and per-payment scope; credit and transfer rows.
- Opening a document from far down an account history and closing only that document, preserving the exact loaded list and scroll.
- Existing linked-document actions and permissions for administrator versus explicitly allowed/denied staff.

Use a disposable/staging environment for financial mutation testing. Pure rendering previews cannot establish correctness of a live stock/payment reversal.

## 14. Local browser state and data preservation

Browser-local state includes trusted-device identity and unsaved work, not just visual preferences. Search for these constants before changing persistence:

| Key/symbol | Purpose |
| --- | --- |
| `computer_shop_trusted_device_token_v38` / `POS_DEVICE_TOKEN_KEY` | Trusted-browser identity |
| `computer_shop_pos_bill_drafts_v16` / `POS_DRAFTS_KEY` | Local POS bill drafts |
| `computer_shop_document_draft_tabs_v18` / `DOCUMENT_DRAFT_TABS_KEY` | Open document draft tabs |
| `computer_shop_product_form_draft_v1` / `PRODUCT_FORM_DRAFT_KEY` | Product form draft |
| `computer_shop_quote_to_pos_invoice_v23` / `QUOTE_TO_POS_KEY` | Quotation/reservation/invoice-to-POS handoff |
| `computer_shop_pos_split_left_percent` | Desktop workspace split |
| `shop_pos_wholesale_catalog_refreshed_at` | Catalog refresh bookkeeping |
| `gatronix_store_cart_v46` | Public store cart |

There are also per-document draft keys generated by helper functions and Supabase's own session storage. Clearing all site data can discard work and trusted-device identity; it is not a neutral cache refresh.

Local drafts are distinct from database-backed shared sale drafts. Empty POS bills deliberately reset their customer after refresh/PIN login, while bills containing items retain their ongoing work.

Backups/reset preserve specific accounts, settings and other structures by design. Do not run Start Fresh or restore to diagnose an ordinary UI/login issue. Its existing exact confirmation phrase and safety-backup behavior belong to an explicit owner-authorized reset workflow.

## 15. Recent committed history

| Commit | Change |
| --- | --- |
| `faff984` | Main Cashflow Period balance, combined payment/account column and preservation of account history under document preview |
| `4e63c1d` | Manual cashflow deletion permission, backend reversal and account running balances/month headings |
| `6a101e2` | Smooth matching-size POS saving-to-receipt transition |
| `863964b` | Compact customer search dropdown |
| `99a702f` | Earlier inline customer search and dark saving screen |
| `4eeeaec` | Intelligent product/customer search and saving feedback foundation |

Use `git show <commit>` for exact diffs. These are source-history facts, not a list of verified production deployments.

## 16. Practical continuation workflow

1. Read this guide, inspect current status/history, and look for repository instructions.
2. Restate the requested behavior briefly; if the owner explicitly says "explain first," investigate and explain before editing.
3. Search for the relevant screen/helper and the latest SQL definitions. Prefer `rg`/`rg --files`.
4. Decide whether the request is frontend-only, SQL-backed, Edge-Function-backed, or spans more than one layer.
5. Make a bounded change preserving source-document, stock, balance, permission and retry behavior.
6. Add or run meaningful checks for business logic; visually verify appearance/interaction changes.
7. Inspect the diff and ensure unrelated personal files, maintenance scripts, credentials and generated previews are excluded.
8. Report what changed, how it was checked, and any actual limitation or unfinished work.
9. Give explicit owner-run commands and the exact SQL/function deployment requirements. Do not claim an unperformed live deployment succeeded.

Use the existing checkout for normal continuation. The owner values completed work, compact dark/mobile interfaces, understandable explanations and control over publishing changes. Avoid broad redesigns, changing customer-facing wording to expose implementation details, or requiring repeated confirmation for ordinary authorized local fixes.

## 17. Server-time follow-up — 14 December 2026

The owner reported bills receiving wrong dates when the shop PC's clock is wrong. Automatic POS dates now come from a read-only Supabase server clock, not the device's wall clock.

- Run `supabase/sql/092_server_business_time.sql` after 091, then deploy the frontend and reload shop devices. No Edge Function deployment is required. Existing records are not automatically re-dated.
- `src/lib/businessClock.js` owns the sampled clock and Sri Lanka date/boundary helpers. It advances using `performance.now()`, not `Date.now()`, and throws before its first successful synchronization rather than silently using local time.
- `src/lib/syncBusinessClock.js` fetches `get_business_time_v92` through an isolated, non-persistent public client. Expired POS-session tokens are not reused for the clock lookup. The endpoint returns only server time, business timezone and business date.
- `src/components/ServerTimeGate.jsx` wraps the POS route before login/forms mount. It provides initial progress/retry feedback and refreshes the sample every five minutes, on visibility resume and on reconnect. The public storefront route is unaffected. After an initial successful check, transient refresh failures retain the running server-derived clock.
- `todayInputDate`, document-date defaults, generated timestamps and current-period presets use the synchronized clock. `fmtDate`, receipt/WhatsApp date formatting and generated report timestamps use Sri Lanka time. Date filters use explicit Sri Lanka midnight boundaries independently of the device timezone.
- Explicit date-picker choices, existing draft dates and old document dates are preserved. Do not replace deliberate historical dates indiscriminately. Normal POS checkout samples its automatic date when saving, while dated document forms keep their chosen date.
- Migration 092 changes the session timezone of existing `next_document_no` and `replace_retail_wholesale_invoice_v83` functions to Sri Lanka without replacing their bodies or weakening existing stock/payment/Wholesale/permission guards.
- `tests/businessClock.test.mjs` checks incorrect device clocks, elapsed-time advancement, resampling/latency, date boundaries, explicit dates and timezone-independent report bounds.
- `tests/serverBusinessTimeSql.integration.mjs` uses the existing temporary PGlite installation. It checks public clock access, response scope, retained function bodies, numbering, invoice date checks, historical corrections and rerun safety. It does not connect to Supabase.
- Validation: `npm run build` passed. `node --test tests/*.test.mjs tests/cashflowSql.integration.mjs tests/serverBusinessTimeSql.integration.mjs` passed all 51 checks. A local browser preview with sample data verified device years 1999/2099, preserved manual dates, initial connection failure and successful retry. No live records were changed during these checks.
- The latest migration is now 092; the next unused number is 093 in this checkout. Confirm that again before adding a later migration.
- The earlier shop-PC JWT/login-recovery issue remains separate and unresolved. This change does not repair Windows time or override Supabase authentication validity checks.

## 18. Product search relevance — 16 December 2026

The owner reported that `500w` returned 500GB products before actual 500W products. Migration 090 normalizes `500w` into `500 w`; independent prefix matching lets `w` match `warranty`, and the previous equal scores fall back to item-code order.

- Run only the new `supabase/sql/093_product_search_relevance.sql` in Retail Supabase after 092. No frontend or Edge Function deployment is needed for this change; refresh POS to discard existing search results. Do not rerun migration 090 afterward, because that restores the older search function.
- The existing `search_catalog_v90` RPC signature is retained. Exact barcode/code matches still lead, then complete name matches, bounded name phrases, whole name words, literal metadata matches, identifier prefixes, name prefixes, other prefixes and typo suggestions. Whole words also receive a higher score than prefixes. Item code and product ID are final tie-breakers, and sorting occurs before the result limit.
- The `500 w` name phrase matches normalized `500W` and `500 W` names, while `500GB ... warranty` remains a weaker partial match. Suggestions remain available; this task changes ranking rather than removing all partial results.
- Product/category/brand data, the existing search index, automatic index-maintenance triggers, numeric matching, catalog/category/owner/inventory/active filters, result shape, authenticated access and invoker security are preserved.
- `tests/catalogSearchSql.integration.mjs` uses the existing optional PGlite installation and its bundled `pg_trgm` extension. It loads the original migration 090, reproduces the owner's ordering failure, applies 093 and checks literal/partial/fuzzy ranking, spacing, word order, strict numbers, exact identifiers, filters, limit ordering, permissions and safe reruns against disposable sample products.
- Validation: `node --test tests/catalogSearchSql.integration.mjs` passed all 11 reported checks. No frontend source changed, and the migration has not been applied to live Supabase by this session.
- Latest SQL is now 093; next unused number in this checkout is 094. Re-check before creating another migration.

## 19. Party history and balance investigation — 16 December 2026

The owner supplied `C:/Users/abdul/Downloads/PC-8A5109-transaction-history.pdf`, which shows eight documents and LKR 26,250 outstanding. They confirmed invoice 2610000385 totals LKR 9,550, with LKR 5,000 cash and LKR 4,550 credit. Assuming the other completed cash invoices were fully paid and no opening balance, the shown history nets to LKR 17,200; the difference is LKR 9,050. The earlier history/PDF used only the first payment method and full invoice amount. Its current balance came directly from `customers.due_balance - store_credit_balance`, so correcting the table alone cannot prove or repair the live discrepancy.

- The owner also received `permission denied to set parameter pg_trgm.word_similarity_threshold` when running 093. The current 093 removes the function SET clause and replaces the threshold-dependent candidate operator with explicit `word_similarity(seed, search_text) >= 0.3`. Rerun the updated 093; no privilege expansion is needed. The search integration suite now reports 12 passing checks, including independence from session threshold settings.
- `094_party_history_balances.sql` adds a read-only, authenticated, security-invoker `get_party_history_v94(profile_id, limit, offset)` RPC. It returns exact-profile documents, all recorded payment splits, signed movement, balance after, stored balance, history net, reconciliation difference, total count and a full-history snapshot fingerprint. Window balances and reconciliation cover all history before pagination.
- Invoice/refund movement is total minus actual cash-in plus actual cash-out. Non-cash Credit is never deducted as money or added twice. Separate payment documents use cash-out minus cash-in. Purchases/trade-ins/reservations/purchase returns use their tracked party delta; cancelled reservation advances stay credited. Consignment owner movements are included even when the buyer is another profile. Drafts, quotations and jobs do not create debt.
- `src/components/PartyHistoryTable.jsx` replaces Description with Balance after. It shows each payment in green and credit in red, including both parts of a split, and keeps the full document amount separate. Rows stay newest first, with balances calculated chronologically from zero. A mismatch shows a prominent warning explaining that the running history does not reconcile; no unproven opening balance is invented.
- `src/lib/partyHistory.js` loads exact-profile pages and complete PDFs. `CustomersSuppliersPage` cancels stale profile requests and refreshes from the beginning if pagination sees a changed snapshot. PDF export obtains fresh complete history and refuses mixed snapshots. `partyTransactionHistoryPdf.js` uses the same splits and balances, removes Description, colors each payment line, and prominently includes any discrepancy warning.
- Deploy: run corrected 093 and new 094 in Retail Supabase, then publish the frontend. No Edge Function change. No financial record is rewritten by either migration.
- Read-only SQL Editor investigations are in `supabase/diagnostics/pc_nation_balance_audit.sql` (profile/documents/payment detail) and `supabase/diagnostics/party_balance_audit.sql` (all profiles with differences). They need neither the new RPC nor a POS token.
- Tests use real `apply_customer_outstanding_delta`, base `save_pos_invoice` from 020 and `save_party_payment_v29` functions against disposable PostgreSQL tables. The eight stated transactions produce stored/history LKR 17,200; injecting a separate LKR 9,050 discrepancy leaves stored LKR 26,250 and flags it. Other checks cover existing credit, returns, paid methods excluded from cashflow totals, supplier payments, cancelled reservation advances, consignment owners, more than 300 documents, permissions/RLS and safe read-only reruns. This tests the accounting core; it is not an audit of the live deployment or every checkout wrapper.
- Validation: the production build passed and the combined ordinary/SQL suites reported 82 passing checks. Local browser sample-data checks confirmed dark desktop/mobile display, payment/credit colors, reconciliation warnings and table document callbacks. Generated sample PDFs were rendered and visually inspected for both matching and mismatching balances. The local samples are not replacements for the owner's real PC Nation statement.
- **Historical investigation limitation, since resolved in section 20:** this first audit omitted the existing openings and incorrectly described the resulting differences as unresolved. The earlier chat and the authenticated Supabase CLI connection were subsequently recovered. Do not rely on the zero-opening assumption above for the 16 original profiles.
- Latest migration is 094; the next unused number is 095 in this checkout. Preserve the pre-existing untracked `supabase/maintenance/` directory.

## 20. Verified opening balances and clean history — 16 December 2026

The original project chat (`Review project for improvements`) was recovered through `read_thread`. The owner first supplied 13 starting receivables totalling LKR 263,945 (including Global Trandings 31,195, Sahara Computers 19,850 and Akeel 141,000). The earlier assistant applied them directly to customer totals and verified them, without creating sale or payment documents. A later owner request supplied Universal Mobiles 8,800, PC Nation 9,050 and techno computers 50,000, totalling LKR 67,850, effective 1 September 2026. The latter are also recorded in the live private `customer_opening_credit_audit_20260901` table and the original untracked September maintenance SQL.

Every one of the 16 differences in the owner's CSV equals its original opening amount. Combined openings are LKR 331,795; unexplained differences after including them are zero. PC Nation's stored LKR 26,250 = opening 9,050 + recorded document movements 17,200. The issue was the recently added history/audit calculation omitting known openings, not an incorrect PC Nation stored total or split payment.

- `095_party_opening_balance_history.sql` creates read-only, RLS-protected `party_opening_balances` metadata and a new invoker RPC `get_party_history_v95`. The frontend uses v95; old v94 remains for compatibility. No existing document/customer/payment/accounting function is replaced.
- The owner import is `supabase/maintenance/2026-12-16_record_original_opening_balances.sql`. It records the exact 16 verified original openings without applying them again. It checks IDs/names, refuses conflicting opening data, and is safe to rerun. Keep this file local; the numbered schema migration contains no customer-specific balances. Preserve all older maintenance files unchanged.
- Run 095, then the new owner import, then deploy/refresh the frontend. No Edge Function change. The first 13 original effective dates were not specified, so their date stays NULL and is displayed as Opening; the other three retain 2026-09-01. Opening rows always precede document movements in the balance calculation and appear last in newest-first history. Never use the present residual difference as an inferred opening.
- The RPC includes opening rows and `opening_balance`, `transaction_net`, combined `history_net`, and `document_count`. Every page's running balances and reconciliation include openings before limiting rows. Snapshot fingerprints include opening metadata. Recording an opening cannot add cash, stock, sales, accounting entries or a second customer balance movement.
- History/PDF now show Opening Balance / Brought forward, retain green payments and red credit, remove long review instructions and per-row change captions, and show only a compact line for a genuine remaining difference. Opening rows have no document-preview action. Document count excludes them; entry count includes them.
- The read-only diagnostics now join the verified opening metadata and require 095 plus the registration script. The global audit should be empty for the provided 16-profile snapshot after registration.
- New logical backups include and restore opening metadata through the existing snapshot trigger pattern. Parent deletion cascades opening metadata so core restore/reset can recreate profiles. Older snapshots without the metadata do not infer an opening; review registration against the restored state. No existing backup or reset function body is replaced.
- Existing CLI access works with `npx --yes supabase@2.116.0 db query --linked ...` outside the restricted network environment. Read-only live queries verified the private three-profile opening audit. Do not reveal credentials or fetch service-role secrets merely to inspect balances.
- A disposable local PostgreSQL verification replayed the original 16-profile export and PC Nation's actual eight exported document/payment entries. Registering all 16 openings reconciled every profile; reruns preserved opening rows and every customer/document/payment record. The shared integration suite also checks signed openings, unknown dates, pagination, duplicate prevention, RLS and no financial rewrites.
- Validation: production build passed; the combined ordinary/SQL run passed 86 checks, followed by 18 passing party-history checks after adding backup/restore coverage (including the two new backup cases). The 16-profile import replay was rerun successfully against the final SQL. Desktop/mobile preview and rendered PDF show a clean opening row, correct PC Nation LKR 26,250, no false warning, and no invoice action on the opening row. No live migration, registration, commit or deployment was performed in this task.
- These changes were prepared locally for owner deployment. Migration 096 is now used by the Retail display-name feature below; re-check before choosing the next number.

## 21. Documents party filtering and mobile clipping

- The Documents list previously loaded the newest 250 shop-wide documents, enriched party names, then filtered by the customer/supplier text. **All** could show only a recent matching bill while a narrower type filter exposed older ones.
- `src/lib/documentSearch.js` resolves matching customer and legacy supplier IDs and applies the party scope in the database before pagination. It preserves unlinked recipient-name searches, product/document-number/type/date scope, and RLS. Name patterns escape wildcards and raw PostgREST OR values are quoted. Stable ordering is `created_at DESC, id DESC`.
- `DocumentsPage` loads 250-row pages with **Load older documents**, retains selection when appending, and cancels/ignores obsolete requests during filtering, lookups and unmount. Paid status and creator/updater text remain client-side filters within the fetched scope; users can load older pages. Product matching retains the existing 1,000-item lookup limit.
- Mobile toolbar/tab sticky offsets inside the overflow container caused an initial blank gap and overlap. The action toolbar, tabs and quick filters now use normal vertical flow, retaining horizontal button scrolling. Quick filters also allow vertical page swipes.
- No migration, financial rewrite or Edge Function change. Deploy the frontend and refresh the POS. Keep pre-existing private maintenance scripts out of Git.
- Verification: all 46 ordinary Node tests pass, including six document-search regression cases; the production build and whitespace checks pass. An isolated browser preview of the actual Documents component verified 350 unrelated newer records cannot hide older customer/supplier matches, loading all 276 matching sample rows, Sales/All switching, supplier-only lookup, clearing filters, and full tab/filter heights at 390px and 320px phone widths. No preview console errors; no live shop data was read or changed.

## 22. Retail display names for Wholesale Catalog products

- Run `096_wholesale_retail_display_names.sql` in Retail Supabase after 095, then deploy the frontend. No Wholesale-project, coordinator or Edge Function changes. The next unused number is 097; re-check before using it.
- `products.retail_display_name` is nullable Retail-owned metadata. The new BEFORE trigger trims blank input to NULL, materializes an override in `products.name`, protects it when the unchanged v76 catalog sync updates the source name, and restores the latest link `wholesale_name` when cleared. `retail_wholesale_product_links.wholesale_name` remains the upstream source. Product/link UUIDs and existing sync/transfer/cost/stock functions remain unchanged. No initial renaming/backfill is performed.
- Both existing product views append `retail_display_name` and `wholesale_name` while retaining invoker/RLS behaviour and existing columns. The search-index trigger also listens for alias-only edits. Existing search relevance/scopes are unchanged; new Retail pickers, sale-line snapshots and labels all consume the effective `products.name`. Historical document descriptions stay saved as before.
- The existing `guard_product_write_v38` still enforces product permissions and active staff. The new trigger function has no public/authenticated execute grant; it does not grant table access. The alias is available only for linked products. Restore mode preserves product snapshots before links are recreated; product JSON backups automatically include the nullable column.
- Products edit shows the original Wholesale name read-only and an optional Retail display name, with a blank-to-default explanation. Draft forms retain link/name metadata. The warranty field is labelled Retail warranty months for linked products: changing display text does not infer/change the actual warranty duration. Existing sync already preserves that setting, so set it explicitly to 3 for the owner's example. Missing migration errors point to 096.
- Disposable PostgreSQL checks run the actual v76 sync, original/current views, product permission guard and v90/v93 search. They verify override persistence, source renames, blank reset, enable/disable, identifiers, price/cost/stock/warranty preservation, unchanged old document descriptions, permissions/lock checks, product snapshot restoration before links and safe migration reruns. All 66 combined ordinary/search/display-name checks, the production build and whitespace checks pass. Desktop/mobile browser checks use isolated sample transport for the actual Products component and verify saving 3-month text/warranty, read-only 4-month source text, draft recovery, clearing the override and ordinary products. No live SQL or publishing was performed.

## Appendix: Retail SQL filenames at handover

The following index is a filename inventory, **not** a command to execute every script. Inspect dependencies and the installed schema first.

```text
001_initial_schema.sql
002_structure_updates.sql
003_products_stock_updates.sql
004_nested_categories_updates.sql
005_stock_page_filters_no_sql_needed.sql
006_documents_purchase_transit_updates.sql
007_document_numbering_stock_fix.sql
008_numbering_selection_edit_updates.sql
010_document_edit_reapply_updates.sql
011_document_drafts_filters_delete.sql
012_collapsible_tree_live_search_no_sql_needed.sql
013_pos_invoice_payment_types.sql
015_pos_payment_popup_customer_balance.sql
016_pos_payment_screen_parties.sql
017_cashflow_parties_supplier_picker_no_sql_needed.sql
018_tradein_purchase_split_payments.sql
020_pos_existing_balance_settlement.sql
022_jobs_quotes_updates.sql
023_quote_convert_dropdown_no_sql_needed.sql
024_cod_orders_and_save_time_numbering.sql
025_cod_courier_tracking.sql
026_daily_cod_tracking_schedule.sql
027_product_assemblies.sql
028_assembly_discounts_and_pos_line_allocation.sql
029_party_payments_cashflow_documents.sql
030_company_branding_a5_printing.sql
031_daily_backups_party_rules.sql
032_jobs_workflow.sql
033_inventory_documents_cod_delete.sql
034_warranty_register_and_claims.sql
035_pos_credit_choice.sql
036_invoice_returns_and_zero_exchanges.sql
037_non_stock_products.sql
038_trusted_devices_staff_pins_permissions.sql
039_fix_security_admin_rpc_ambiguity.sql
040_realtime_business_sync.sql
041_admin_app_settings.sql
042_double_entry_accounting_statements.sql
043_cash_accounts_transfers_cod_printing.sql
044_tech_assistant_permission.sql
045_ai_memory_pos_tools_voice.sql
046_online_storefront.sql
047_online_store_orders.sql
048_assistant_business_data.sql
049_store_category_sync.sql
050_admin_start_fresh.sql
051_assistant_product_search.sql
052_party_codes_thermal_labels.sql
053_compact_party_codes.sql
054_assistant_strict_product_relevance.sql
055_two_letter_party_codes.sql
056_whatsapp_register_margin_cheques.sql
057_unconfirmed_sales_job_documents.sql
058_staff_document_attribution.sql
059_assistant_pos_staff_handbook.sql
060_assistant_exact_pos_workflows.sql
061_party_profile_editing.sql
062_start_fresh_and_aronium_imports.sql
063_party_delete_review_reservations.sql
064_quantity_only_stock_adjustments.sql
065_purchase_cashflow_payment_rules.sql
066_delivery_orders_prepaid.sql
067_sales_invoice_corrections.sql
068_sales_invoice_deletion.sql
069_enforce_payment_cashflow_setting.sql
070_all_payment_account_balances.sql
071_track_non_cashflow_payment_accounts.sql
072_purchase_edit_final_stock_validation.sql
073_random_five_character_job_codes.sql
074_inventory_conditions_reservations_consignment_dashboard.sql
075_edit_party_payments_documents_ui.sql
076_retail_wholesale_bridge.sql
077_round_automatic_prices_and_reset_empty_pos_customer.sql
078_pos_payment_layout_walkin_refunds.sql
079_walkin_refunds_stock_adjustment_delete.sql
080_wholesale_bridge_digest_schema.sql
081_wholesale_sale_edit_and_cancellation.sql
082_transit_arrival_and_component_credit.sql
083_sales_invoice_buyback_date_corrections.sql
084_pending_wholesale_transfer_cancellation.sql
085_all_payment_account_transfers.sql
086_supplier_profile_links.sql
087_retail_wholesale_returns.sql
088_wholesale_invoice_replacements.sql
089_fixed_selling_prices_on_cost_changes.sql
090_intelligent_product_search.sql
091_cashflow_deletion_and_account_ledger.sql
092_server_business_time.sql
093_product_search_relevance.sql
094_party_history_balances.sql
095_party_opening_balance_history.sql
```
