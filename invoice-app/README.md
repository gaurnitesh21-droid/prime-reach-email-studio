# Private invoice workspace — deployment and acceptance

This branch adds a private Google Apps Script web application and an Invoices entry point in Email Studio. It deliberately does not publish customer, product, seller, bank or invoice data to GitHub Pages. The existing email builder and its local product library are unchanged. The invoice product master is separate until a deliberate migration is performed.

## Deploy using the business Google account

1. Sign into the business Google account and open https://script.google.com/home. Create a **new standalone project**, not the existing website enquiry script.
2. Copy `Code.gs` into the default script file. Add an HTML file named **Invoice** and copy `Invoice.html` into it.
3. In Project Settings > Script Properties, add:
   - `OWNER_EMAIL`: the exact Google account email that owns and uses the invoice workspace.
   - `TEMPLATE_ID`: the spreadsheet ID of the latest Compact Branded Proforma Invoice workbook containing **Domestic PI**, **Compact Style PI**, and **Proforma Invoice Template**. Use the ID from its URL, not the older standalone export workbook.
4. Select and run `setup` once in the editor. Review and authorize the required Google Sheets, Drive, URL Fetch and Gmail permissions. It creates a private database workbook and a private output folder, and stores their IDs in Script Properties. It does not modify the existing template workbook. Run again safely if setup was interrupted.
5. Deploy > New deployment > Web app. Execute as **User accessing the web app** (or your own account if that is the only supported setting and the owner check succeeds). Set access to **Only myself**. Do not use Anyone or anonymous access. If the owner check fails, correct the deployment identity; do not remove the check.
6. Open the /exec deployment URL while signed into the configured account. Confirm access is denied to another account. Add sample records to Seller, Bank, Customer and Product Masters. Use dummy details for tests.
7. Once the acceptance tests below pass, merge the branch to main and open the GitHub Pages Email Studio. Click Invoices and paste the /exec URL. Only the URL is stored locally; the private app opens in a new authenticated tab. No customer or banking records are stored in browser local storage.

## Acceptance tests (live Google environment required)

- Add/edit/archive/restore each master type. Refresh from Google Sheets and check the dropdowns. Archived records cannot be selected for new invoices. Use unique seller prefixes.
- Create domestic, compact export and full export PIs with 1, 3 and 25 lines; confirm unused rows are hidden in the original PDF and no control cells are printed. Verify actual logo placement, merged-cell writes, long text wrapping, page breaks, bank details and totals. Template copies are temporary and trashed after export; original templates remain unchanged.
- Verify original and enhanced PDFs. Check the generated shareable PNG, right-click Copy Image fallback and Save PNG. PNG is an enhanced rendering, not an exact rasterization of the original PDF; it uses the seller name and does not include the logo. The PDF is the authoritative saved artifact.
- Verify currency precision (INR/USD 2 decimals, JPY 0, OMR/KWD/BHD 3), GST/discount and all five charge types. The existing domestic template aggregates charges in one total row; export templates aggregate packing, handling and other charges in Other Charges and include a textual breakdown. One invoice-wide tax rate is used; mixed-tax items and special tax treatments need separate handling. The app does not decide tax eligibility.
- Verify separate domestic/export numbering, retry idempotency, and revision numbering. The original issued PDF and snapshot remain intact; revisions use current active master records and require review.
- Test Gmail draft with a test recipient. Only test Send after explicit confirmation, using your own test address. No automatic emails are sent when generating an invoice.
- Check direct Sheet edits and refresh; maintain the header row, IDs and status columns. Direct manual changes do not automatically update the optimistic-concurrency timestamp. Use the app for edits whenever possible.

## What has and has not been verified

Source syntax and mocked server-side business rules were checked: domestic arithmetic, numbering, idempotent retry, revision retention, rejection of wrong seller bank and archived product, export numbering, LUT tax validation and Indian amount words. Live Apps Script deployment, real Sheets PDF export, Google authentication, clipboard and Gmail actions have not been tested. The branch is a development implementation, not production-ready until the acceptance checks pass. No customer data or real bank data is included.

## Existing template mapping

| Template | Source tab | Product rows | PDF range |
| --- | --- | --- | --- |
| Domestic | Domestic PI | 17–41 | A1:I55 |
| Compact export | Compact Style PI | 24–48 | A1:J66 |
| Full export | Proforma Invoice Template | 26–50 | A1:J78 |

The template adapter fills the existing cells and replaces computed totals in a temporary copy with validated server-side values. The original workbook is not overwritten. The original PDF may require layout tuning after live rendering. Enhanced PDF is generated independently. All issued invoices are recorded in PI History with a complete JSON snapshot, including line items, and the saved PDF file ID. No separate PI Line Items tab is created in this version.
