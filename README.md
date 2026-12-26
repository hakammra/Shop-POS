# Computer Shop POS - v12 Collapsible Trees + Live Search

For a current project overview, setup, business rules, migration map, testing and continuation context, read [AI_HANDOVER.md](AI_HANDOVER.md). This README's opening v12 heading is historical; later sections cover newer changes.

Replace these files in your current project:

- `src/App.jsx`
- `src/styles.css`
- `README.md`
- `supabase/sql/012_collapsible_tree_live_search_no_sql_needed.sql`

## Supabase

No SQL update is required for v12. The included SQL file is only a note.

## What changed

- Product/category trees are now collapsible.
- By default only the first level of category folders is shown.
- Click `+` / `-` to expand or minimize categories.
- Document product picker also uses collapsible category folders.
- Products and Stock pages now live-search automatically while typing.
- When live search is active, it searches all products and ignores selected category.
- When you click a category, the typed search text is kept but ignored, and category filtering becomes active again.
- Clicking inside the search box alone does not change the filter; only editing the text changes it.

## Gemini Tech Assistant

The Tech Assistant page calls Gemini through the `tech-assistant` Supabase Edge Function. The API key is never stored in the browser bundle.

1. Run `supabase/sql/044_tech_assistant_permission.sql` and then `supabase/sql/045_ai_memory_pos_tools_voice.sql` in the Supabase SQL Editor.
2. Create a Gemini API key in Google AI Studio.
3. Store it as an Edge Function secret: `npx supabase secrets set GEMINI_API_KEY=YOUR_KEY`.
4. Optional model override: `npx supabase secrets set GEMINI_MODEL=gemini-3.5-flash`.
   For lower free-tier demand, use `npx supabase secrets set GEMINI_MODEL=gemini-3.5-flash-lite`. The function automatically retries `429` and `503` failures once with `GEMINI_FALLBACK_MODEL`, which defaults to `gemini-3.5-flash-lite`; override it with `npx supabase secrets set GEMINI_FALLBACK_MODEL=MODEL_ID` if needed.
5. Deploy: `npx supabase functions deploy tech-assistant`.

Existing staff receive the assistant permission when migration 044 is applied. Administrators can enable or disable it later from Settings, Users & Security.

Migration 045 adds safe read-only product/stock lookup, admin-reviewed supplier memory, English/Tamil answer preferences, browser voice input and playback, and bounded text conversation history. By default each staff member keeps at most 10 conversations for 30 days and each conversation is trimmed to 30 messages. Supplier-list images are sent to Gemini for extraction but are not stored by the app; an admin reviews the extracted text before saving it.

Product and supplier results are only queried when the question explicitly asks for shop stock, price, products or supplier-list information. Video requests return specific clickable YouTube searches; direct video URLs are not invented when live search is unavailable. Read aloud is a toggle, so the same button stops the current answer.

Run `supabase/sql/048_assistant_business_data.sql` after migration 045, then redeploy the `tech-assistant` Edge Function to add read-only business questions. Administrators automatically have access. Staff require the separate **Allow AI to read customer, supplier and financial data** permission. The assistant can then look up matching customer purchases, documents, customer balances, supplier payables and operational totals. Contact details are not sent to Gemini, the assistant cannot edit records, and saved business conversations are hidden automatically if the permission is later removed.

Run `supabase/sql/051_assistant_product_search.sql` after migration 050, then redeploy the `tech-assistant` Edge Function. Migration 051 improves product ranking for item codes, barcodes, model numbers, capacity and wattage searches, while keeping the lookup read-only. Staff with Tech Assistant permission also receive the floating Assistant launcher on every POS page, including the mobile layout.

The current Edge Function also performs compatibility-aware catalogue planning and filters the visible product cards through the assistant's final specification check. Redeploy `tech-assistant` after updating the function so device-model questions can search likely part specifications and unrelated same-brand products are not shown as matches.

Run `supabase/sql/054_assistant_strict_product_relevance.sql` after migration 053. It prevents one-word catalogue matches from becoming suggestions, requires the requested product class, and makes numeric requirements such as screen size and pin count mandatory. No Edge Function redeploy is needed for the SQL itself, but the compatibility-aware function code above must also be deployed.

## Thermal profile and job labels

Run `supabase/sql/052_party_codes_thermal_labels.sql` in the Supabase SQL Editor, then run `supabase/sql/055_two_letter_party_codes.sql`. Migration 055 converts both customer and supplier profiles to the same compact `AB-A1B2C3` format: the first two letters of the name, no `CUS` or `SUP` prefix, and a short unique part. Profile pages and selected repair jobs can then open the code-only thermal-label designer, choose small label dimensions such as 20 × 10 mm or 30 × 15 mm, swap orientation, preview the result, and print through the operating system printer dialog.

## Register, cheques and minimum profit

Run `supabase/sql/056_whatsapp_register_margin_cheques.sql` after migration 055. It adds the 5% default minimum-profit rule, cheque references/dates for POS, purchases and party payments, the Cheque bank payment type, and per-device daily register opening/closing reconciliation. The completed-sale screen can share its PDF through the device share sheet; on desktop browsers it downloads the PDF and opens WhatsApp so the file can be attached to the chosen chat.

## Unconfirmed sales and job receipts

Run `supabase/sql/057_unconfirmed_sales_job_documents.sql` after migration 056. POS staff can then save a sale for internal review without posting payment, customer balances, accounting, or reports. Migration 063 adds inventory reservation while the sale is waiting for review. The Documents page shows the internal marker, lets staff edit or delete an unconfirmed sale, and lets an administrator load it into POS for final confirmation. Customer printouts, PDFs, and WhatsApp copies deliberately remain ordinary **Sales Invoice** documents with no visible internal-review wording. Repair jobs can also print or download a dedicated landscape job receipt.

Run `supabase/sql/058_staff_document_attribution.sql` after migration 057. Every new document keeps the active PIN-unlocked POS staff member as its creator and the most recent editor separately. COD orders also lock that creator as **Placed by**, providing a reliable basis for future staff commission reports; another staff member editing the order cannot take ownership of it.

Run `supabase/sql/059_assistant_pos_staff_handbook.sql` after migration 058, then redeploy the `tech-assistant` Edge Function. It adds an admin-editable POS Staff Handbook under **Settings → AI Assistant** and seeds the current sales, return/exchange, COD, job, quotation, payment, purchase, cheque, printing, and daily-register procedures. Staff can ask how to perform a workflow without receiving source-code or write access. The assistant uses exact handbook steps and asks a focused clarification when the correct workflow is uncertain.

Run `supabase/sql/060_assistant_exact_pos_workflows.sql` after migration 059, then redeploy `tech-assistant`. It gives clear POS how-to questions a deterministic answer from the approved handbook instead of allowing the AI model to replace the workflow with generic POS advice. The COD guide explicitly starts from **COD Orders → New Order**, reserves stock on save, and creates the final sale only through **Payment Received - Create Sale**.

Run `supabase/sql/061_party_profile_editing.sql` after migration 060. Customer/Supplier profiles then have **Edit Profile** for contact corrections and safe role promotion. An existing supplier can be marked as a customer, or an existing customer as a supplier, while keeping one profile, synchronizing the purchase supplier record, and retaining existing roles and document history.

## Online storefront

Run `supabase/sql/046_online_storefront.sql` in the Supabase SQL Editor after migration 045. It creates the public catalogue API, separate website-content tables and the public product-image bucket.

Run `supabase/sql/047_online_store_orders.sql` after migration 046 to connect storefront checkout to the POS Online Orders page. A website submission is stored as an order request only; it does not create a sale, cashflow entry, COD order, or stock movement until a later confirmation/conversion workflow is added.

Run `supabase/sql/049_store_category_sync.sql` to add any POS categories created after the original storefront migration. It also keeps future POS categories synchronized automatically. The public category menus use the full POS hierarchy, for example `Accessories › Mouse › Mouses`.

- Public shop: `/store`
- Store administration: `/store/admin`
- Admin login: the email and password linked to the active POS administrator. Staff PINs cannot open Store Admin.

The POS remains the source of truth for item code, selling price, stock and warranty. Website names, descriptions, images, badges, category presentation and published status are stored separately. Existing active products are published during the first migration; products added later must be reviewed and published in Store Admin.

Checkout creates an Online Order request for staff review but does not charge the customer, create a sale, change cashflow or reserve stock.

## Start Fresh reset

Run `supabase/sql/062_start_fresh_and_aronium_imports.sql` after migration 061. It updates the administrator-only reset under **Settings → Backups & Restore → Start Fresh** for the newer cheque-payment schema. Unlock the POS with an administrator PIN before running the reset.

Run `supabase/sql/063_party_delete_review_reservations.sql` after migration 062. Review sales then reserve tracked stock while awaiting administrator confirmation, release the reservation when deleted, and convert it into the normal stock deduction when confirmed. Administrators can also delete unused customer/supplier profiles, while profiles with balances, documents, supplier purchases, or warranty history remain protected.

Run `supabase/sql/064_quantity_only_stock_adjustments.sql` after migration 063. Stock Adjustment then changes Sellable, Damaged, or Checking quantities without changing a product's average cost or selling price and without creating cashflow. Inventory gains and losses remain valued at the existing average cost for accounting. Reserved units remain protected and must be released through their source COD or review-sale document.

Run `supabase/sql/065_purchase_cashflow_payment_rules.sql` after migration 064. Purchase and Stock in Transit payments then respect the selected payment type's **Affects Cashflow** setting. The migration also removes earlier purchase cashflow rows made through payment types that are currently configured not to affect cashflow; document totals and payment status remain unchanged.

Run `supabase/sql/066_delivery_orders_prepaid.sql` after migration 065. The former COD queue then becomes Delivery Orders with COD and Prepaid modes. COD continues to reserve stock until courier settlement, while Prepaid records payment and creates the linked sales invoice immediately. Both modes share packing, dispatch, tracking, returns, WhatsApp notices, and three address-only labels per A5 sheet.

Run `supabase/sql/067_sales_invoice_corrections.sql` after migration 066. Administrators, and staff explicitly granted **Edit finalized sales documents**, can correct a posted sales invoice from Documents. Saving reverses and reapplies its stock, customer balance, payment, cheque, cashflow and accounting effects while retaining its original invoice number and creator.

Run `supabase/sql/068_sales_invoice_deletion.sql` after migration 067. Administrators, and staff explicitly granted **Delete finalized sales documents**, can delete an eligible sales invoice with automatic reversal of stock, customer balance, payment, cheque, cashflow and accounting effects. Invoices with linked returns, warranties or dependent documents remain protected. Closed daily-register totals are also kept synchronized after later cashflow corrections.

Run `supabase/sql/069_enforce_payment_cashflow_setting.sql` after migration 068. This enforces **Affects Cashflow** at the cashflow table for every workflow, including purchases, sales and document corrections. Payment types with the setting disabled can still mark a document as paid, but cannot add Cash In or Cash Out to the shop register. The migration also removes earlier incorrect cash movements made with currently opted-out payment types without changing document, stock, cost or party-balance records.

Run `supabase/sql/070_all_payment_account_balances.sql` after migration 069. The Cashflow page then shows every payment type, ordered by cash, bank, credit and other and by usage within each group. Credit cards show recorded non-cash activity, while opted-out and inactive methods are clearly marked. Transfers remain limited to active cash/bank methods that affect cashflow. Existing paid payment types can also be reclassified between Cash drawer, Bank account and Other from Settings.

Run `supabase/sql/071_track_non_cashflow_payment_accounts.sql` after migration 070. Paid methods with **Affects Cashflow** disabled then retain payment-account movements and running balances without entering Cash In, Cash Out, Net, transaction-history exports or the daily register. The migration restores recoverable opted-out payments previously removed by SQL 65/69. Purchase save/edit keeps these account movements from then on.

Run `supabase/sql/072_purchase_edit_final_stock_validation.sql` after migration 071. Purchase edits then validate the final stock quantity after the old and revised quantities are compared. A valid edit is no longer rejected merely because reversing the old purchase would be temporarily negative; cost, supplier balance, payments, account movements and stock history still use the existing transactional reverse-and-reapply process. Final stock must remain non-negative and cannot consume reserved units.

Run `supabase/sql/073_random_five_character_job_codes.sql` after migration 072. New repair jobs then receive a unique, non-sequential five-character code such as `7K3MP`. Codes always mix letters and digits and omit easily confused characters; existing job numbers are retained unchanged.

Run `supabase/sql/074_inventory_conditions_reservations_consignment_dashboard.sql` after migration 073. It adds Stock Condition Transfer documents for moving the same units between Sellable, Damaged, and Checking without cashflow or cost changes; Reservation Orders that reserve stock and optionally record a customer advance; and Consignment Intake/Return documents for stock owned by another person. Consignment payout is used as sale-time cost, so the owner payable is created only when the item sells and gross profit is the shop commission. The Dashboard also gains date-range sales, COGS, gross-profit, cash, purchase, outstanding, order, recent-document, and low-stock views with a mobile layout.

Run `supabase/sql/075_edit_party_payments_documents_ui.sql` after migration 074. Customer and supplier payment documents can then be corrected from **Documents → Edit** when an amount, direction, payment account, note, or cheque detail was entered incorrectly. The correction reverses the old party-balance effect and reapplies the corrected payment while keeping payment-account balances, operational cashflow rules, daily-register totals, cheque records, staff audit and double-entry accounting synchronized.

## Wholesale → Retail POS bridge

Run `supabase/sql/076_retail_wholesale_bridge.sql` after migration 075. It adds the separate **Wholesale Catalog** POS folder, Wholesale UUID-to-Retail product links, server-authoritative availability/cost handling, and a durable transfer outbox. A mixed Retail bill can contain normal Retail stock and Wholesale Catalog items. At checkout the Retail Edge Function refreshes availability, posts one idempotent Wholesale credit sale, creates a linked Retail credit purchase from **Gatronix Wholesale**, and posts the normal customer invoice in one Retail transaction. The Retail selling price is never overwritten by catalog refresh or automatic receiving.

Configure the same strong shared secret that was installed in the Wholesale project, but store it only as a Retail Supabase Edge Function secret:

```text
npx supabase login
npx supabase link --project-ref yugacztwnailrrgfcnje
npx supabase secrets set RETAIL_BRIDGE_SHARED_SECRET=YOUR_SHARED_SECRET
npx supabase functions deploy retail-wholesale-bridge
```

Do not use `--no-verify-jwt` for the Retail coordinator: the Retail React app invokes it with the current signed-in session. Never add the bridge secret or either service-role key to `.env`, a `VITE_*` variable, Cloudflare frontend settings, React code, or browser storage.

After deployment, an administrator or staff member with Product-management permission can open POS and choose **Wholesale Catalog → Refresh**. A Retail selling price can then be edited normally and later refreshes preserve it. If Wholesale posts successfully but the Retail transaction fails, the POS keeps the same idempotency key; an administrator can open **Pending transfers** beside the Wholesale Catalog controls and safely retry only the unfinished step.

Run `supabase/sql/077_round_automatic_prices_and_reset_empty_pos_customer.sql` after migration 076. Selling prices automatically recalculated from a changed average cost and the existing markup are then rounded upward to the next LKR 50 (`610 → 650`, `640 → 650`, and `650 → 650`). The Products form uses the same rule when Cost or Markup is changed; a selling price entered manually is not altered. After a page refresh or PIN login, an empty POS bill also returns to Walk-in Customer, while any bill containing items retains its selected customer and ongoing work.

Run `supabase/sql/088_wholesale_invoice_replacements.sql` after migration 087 and redeploy `retail-wholesale-bridge`. A finalized Retail invoice can then change its Wholesale Catalog products or quantities through **Save Changes**. The coordinator durably cancels the original Wholesale sale and linked Retail purchase/invoice, posts the corrected transfer, and recreates the Retail invoice with the same visible invoice number. Interrupted corrections appear as one retryable item under **Pending Wholesale transfers**. Corrections require both **Edit finalized sales documents** and **Delete finalized sales documents** permissions; invoices with linked returns, warranties, or dependent documents remain protected.

Run `supabase/sql/089_fixed_selling_prices_on_cost_changes.sql` after migration 088 to replace automatic markup preservation with stable shelf prices for shop-owned inventory. Purchases, landed receipts, and purchase reversals still update average cost normally. The selling price stays unchanged unless it is below average cost plus **Settings → Minimum profit over cost** (default 5%); only then does it increase to the next LKR 50 above that minimum. It never automatically decreases. A 0% setting still protects break-even cost. The check uses the final transaction cost, so intermediate purchase-edit reversals cannot inflate prices. The migration does not reprice existing products when run, is safe to rerun, and needs no frontend or Edge Function deployment. Explicit manual price/markup edits, Wholesale Catalog pricing, consignment pricing, and backup restoration retain their existing behavior.

Run `supabase/sql/090_intelligent_product_search.sql` after migration 089, then deploy the frontend. POS, Products, purchase, quotation/reservation and delivery pickers use an indexed catalog search with exact barcode/code priority, word-order and unit-spacing handling, and labeled typo suggestions. Numeric specifications remain strict. Product, brand and category edits keep the index synchronized automatically. Search requests are debounced and superseded requests are aborted/ignored; background refreshes use the current query and scope. The POS customer selector opens a compact, scrollable dropdown beneath its textbox without moving the bill or product panels. An empty search lists customers alphabetically below a Walk-in option; every typed letter immediately filters names, phone numbers and customer codes. The picker loads the full permitted customer directory in pages, beyond the initial POS batch and the old 80-result search limit, and supports arrow keys, Enter and Escape. Customer results and the animated saving overlay use the POS theme colors. The dropdown and theme update needs only a frontend deployment when migration 090 is already installed. No additional SQL or Edge Function deployment is needed. Migration 090 is safe to rerun.

POS saving and the finished Print/PDF/WhatsApp options share one dialog frame with matching dimensions. A brief fade reveals the saved result, respects reduced-motion preferences, and adds no delay to saving. On smaller screens the options scroll inside the frame. This visual update needs only a frontend deployment.

Run `supabase/sql/091_cashflow_deletion_and_account_ledger.sql` after migration 090, then deploy the frontend. Administrators can delete standalone manual **Inflow**, **Outflow** and **Account Transfer** documents using **Delete** in Cashflow, a payment account's transaction list, or Documents. Staff require both **Finance → View and add cashflow entries** and the new **Delete manual inflows, outflows and account transfers** permission in **Settings → Users & Security**; existing staff permissions are unchanged. Deletion removes the complete source document and its movements (both sides of a transfer), clears its accounting journal and recalculates register totals. Sale/purchase payments and movements with dependent business records must be corrected through their source documents.

Click a Cashflow payment-account card to see **Balance after** each transaction and dark month headings. Balances include all earlier movements, including rows beyond the first page; **Load older transactions** continues the history. Entries are ordered by posting time, except transfers use the transfer date entered in Cashflow, with stable timestamp/ID ordering for ties. Month boundaries use Sri Lanka time. Credit payment types show cumulative credit activity instead of a cash balance. Migration 091 is safe to rerun and does not delete existing transactions or grant staff permissions. No Edge Function deployment is required.

The main Cashflow table uses a single **Payment / account** column and a **Period balance** starting at zero for the selected date range and payment/account. It includes transfers, excludes credit from the cash balance, and calculates balances before search/direction/document filters hide rows. Newest transactions remain first. In a payment account's history, **View** opens a document above the history; closing the document preserves the history's loaded rows and scroll position. These changes require only a frontend deployment.

Run `supabase/sql/092_server_business_time.sql` after migration 091, then deploy the frontend and reload POS on each device. Before POS opens, a read-only Supabase clock supplies the shop time; automatic document/cheque dates, generated timestamps and current-date report filters use that clock in **Asia/Colombo**. The clock advances using a monotonic timer, so changing the PC's date cannot change new bills, and refreshes every five minutes, on returning to the tab and when connectivity returns. The initial check must succeed; the app offers Retry rather than using an unchecked device date. The public clock response contains no staff or business data and uses an isolated client independent of stored login tokens. Document-number years and the existing invoice future-date check also use Sri Lanka time. Existing documents and deliberately selected dates are not automatically changed. This does not change Windows time or fix the separate JWT/session-recovery issue. No Edge Function deployment is needed.

Run `supabase/sql/093_product_search_relevance.sql` after 092 to improve product result order. Exact barcodes and item codes keep first priority, followed by complete product-name matches, name phrases and whole words, then partial matches and typo suggestions. For example, `500w` and `500 W` put actual 500W names ahead of 500GB products matching `500` and the beginning of `warranty`. Ranking happens before the result limit. Existing catalog/category/owner filters, numeric matching, index updates and authenticated access are retained. This replaces only the existing search RPC; no index rebuild, frontend change or Edge Function deployment is required. Refresh POS and search again after running it.

The optional v91 backend integration checks run against a disposable local PostgreSQL engine: `npm install --prefix tmp/cashflow-sql-check --no-save --package-lock=false @electric-sql/pglite`, then `node --test tests/cashflowSql.integration.mjs`. They never connect to Supabase.

The same temporary engine can run `node --test tests/serverBusinessTimeSql.integration.mjs` for migration 092. Ordinary clock/date tests run with `node --test tests/*.test.mjs`.

For migration 093, run `node --test tests/catalogSearchSql.integration.mjs` using the same temporary engine. It loads the real migration 090 index and `pg_trgm`, reproduces the previous 500W/500GB ordering, then checks the corrected ranking, typo support, scopes, permissions, limits and safe reruns without connecting to Supabase.

If migration 093 failed with permission denied for `pg_trgm.word_similarity_threshold`, rerun the current `093_product_search_relevance.sql`. It now uses an explicit `word_similarity(... ) >= 0.3` comparison and does not change the restricted setting. No extra database privileges are required.

Run `supabase/sql/094_party_history_balances.sql`, then deploy the frontend for the Customers & Suppliers history update. The table and PDF replace Description with Balance after and display every actual payment split: paid methods in green, credit in red. Balances use original business movements, so a LKR 9,550 invoice with LKR 5,000 received adds LKR 4,550 once; a later receipt reduces it separately. Current customer balances are compared with the complete history, including earlier pages. Any difference is visibly flagged in the screen and PDF rather than silently treated as an opening balance or automatically overwritten. History pages use one snapshot fingerprint; PDF export fetches every page and stops if the history changes while loading. The new RPC retains invoker/RLS permissions and does not change financial data. No Edge Function deployment is needed.

For a read-only investigation, `supabase/diagnostics/pc_nation_balance_audit.sql` shows PC Nation's actual document/payment entries and the stored/history difference. `supabase/diagnostics/party_balance_audit.sql` lists differences across all profiles. These run in the Retail SQL Editor without a POS sign-in and do not repair balances. The current versions require migration 095 and the verified opening registration described below. Integration checks run with `node --test tests/partyHistorySql.integration.mjs` using the same temporary PGlite installation; ordinary loader/payment tests are included in `node --test tests/*.test.mjs`.

**Opening-balance correction:** the original owner messages and recorded September opening credits explain all 16 differences in the December export. PC Nation reconciles as LKR 9,050 opening plus LKR 17,200 document movements = LKR 26,250. Run `supabase/sql/095_party_opening_balance_history.sql`, then the local owner import `supabase/maintenance/2026-12-16_record_original_opening_balances.sql`, and deploy the frontend. This registers already-applied openings in `party_opening_balances`; it never adds them again to customer totals or creates sales/cashflow/accounting entries. The import checks exact IDs/names, rejects conflicting records and is safe to rerun. Keep the owner import local with the other maintenance scripts; it contains the shop's customer amounts.

The clean History table/PDF shows an **Opening Balance / Brought forward** row, and every later running balance includes it. Opening entries are the oldest rows and do not open invoice previews. Unknown original dates remain unspecified; the three dated openings retain 1 September 2026. Document counts exclude openings; history counts include them. The long review box, explanatory paragraphs and per-row change captions are removed. A genuine unresolved difference gets one short line. The updated diagnostics require 095 and the opening registration, and subtract the verified openings before reporting differences. No Edge Function deployment is required.

New logical backups include the opening records and restore them after the parent profiles are restored. Restoring an older snapshot without opening metadata does not infer new openings; the verified history registration may need to be reviewed against that restored point in time.

The reset requires the exact phrase `RESET SHOP DATA` and creates a manual safety backup before it clears products, stock, customers, suppliers, documents, cashflow, warranties, online orders, accounting activity and saved assistant conversations. It preserves staff/admin accounts, PINs, trusted devices, permissions, company/application/printing settings, payment methods, online-store settings and assistant supplier knowledge. At least one active administrator must remain.

Uploaded storefront image files are retained in Supabase Storage so the safety backup can restore their product links. Remove orphaned files separately only after the reset has been checked and the safety backup is no longer needed.

## Wholesale Catalog retail names

Run `supabase/sql/096_wholesale_retail_display_names.sql` in **Retail Supabase** after 095, then deploy the frontend. In **Products → select a Wholesale Catalog item → Edit**, the original **Wholesale name** is read-only and **Retail display name** is optional. For example, keep the source's “4 month warranty” name and enter a Retail name saying “3 month warranty”. Catalog refresh preserves the Retail name; clearing it follows the latest Wholesale name again. Product UUID links, availability and transfer pricing keep their existing behaviour. New Retail sale lines, searches and labels use the Retail name; saved historical document descriptions are not rewritten.

Set **Retail warranty months** to the warranty actually offered (for example, 3). Changing the name does not automatically change this separate registration setting. Existing Retail warranty settings already survive catalog sync. No Wholesale-project or Edge Function deployment is required. Existing product-management permissions apply, and the optional name is included in product backup records. Regression checks: `node --test tests/wholesaleDisplayNameSql.integration.mjs` using the existing local PGlite installation.

## Documents filters and mobile layout

Customer / Supplier now scopes the Documents database query before its 250-row page. **All** includes matching sales, purchases and other document types, with **Load older documents** for additional matching rows. Both customer profiles and legacy supplier records are searched, and older responses cannot replace the current filters. No SQL or Edge Function deployment is needed; deploy the frontend and refresh the POS. Mobile action buttons, document tabs and quick filters share normal page flow so fixed sticky offsets cannot leave a gap or cover the next row. Both button rows retain horizontal scrolling.

Regression checks: `node --test tests/documentSearch.test.mjs tests/catalogSearch.test.mjs`.

## Aronium data import

The Products page accepts Aronium's product CSV directly, including its group hierarchy, SKU, cost, markup, selling price, enabled/service flags and quantity. With **Import stock quantity** enabled, negative opening quantities are changed to zero. The Stock page also accepts Aronium's stock-report workbook through **Import Stock** and matches rows by product code.

The **Customers & Suppliers → Import Profiles** action accepts the Aronium customer export. It ignores the built-in Walk-in customer, imports rows marked as customers, treats rows explicitly marked as non-customer as supplier profiles, and safely matches repeat imports by name and phone.
