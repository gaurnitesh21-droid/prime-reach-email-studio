# Prime Reach Business Studio — development foundation

This isolated directory is the beginning of the Cloudflare-hosted replacement, not a production release. The original root Email Studio and invoice-app remain intact. Do not deploy the old owner-only Apps Script as the multi-user solution. No production DNS, Google account settings, templates, emails or data have been changed.

## Implemented in this slice (source only; not yet live tested)
- React/TypeScript responsive shell, light/dark mode, overview and lead manager.
- Google OAuth authorization code flow with PKCE, single-use state, verified Google identity, explicit email allowlist and subject binding. Only Gmail or Google Workspace identities are accepted in this initial implementation.
- Server-side D1 sessions, hashed session tokens, secure HttpOnly cookies, origin checks on mutations, active-user and role checks on every API call.
- Lead creation, edit, status, search/filter of up to 200 loaded records, archive, optimistic version checking and audit entries. Admin/manager can see all leads; sales can see their own; accounts has no lead access. No hard delete. Conversion, reassignment, restore and pagination are not yet implemented.
- Initial relational schema for accounts, contacts, pipelines, deals, activities, template versions and invoice references. These are schema only, not working modules.

## Development and deployment (not yet performed)
1. Use Node 22 LTS or later. From this directory run npm install, npm run typecheck, npm run build, and node --test tests/schema.test.mjs. Commit a reviewed lockfile before production. Run a real browser and API test suite before any production deployment.
2. Create a Cloudflare D1 database, copy wrangler.example.toml to wrangler.toml, substitute its database ID and set APP_ORIGIN to the exact HTTPS staging origin. Apply migrations with npx wrangler d1 migrations apply prime-reach-studio --remote only to the new staging database. Do not point at existing business data.
3. Create a Google Cloud OAuth web client with the exact staging redirect URI APP_ORIGIN/api/auth/callback. External consent configuration is required for personal Gmail accounts; use test users during development. Set GOOGLE_CLIENT_ID and APP_ORIGIN as environment variables and GOOGLE_CLIENT_SECRET as a Cloudflare secret. Never commit credentials.
4. Bootstrap an admin in the staging D1 database using a parameterized SQL statement: INSERT INTO users(id,email,role) VALUES (?,?, 'admin'); use a new UUID and the actual authorized Google email. Add explicit allowlisted test users with roles. Do not grant access solely by domain. Team admin UI is not built yet.
5. Configure a Cloudflare Pages project with root business-studio, build command npm run build, output dist, and D1 binding DB for both relevant environments. Set exact staging origin and OAuth redirect. Use staging first. No DNS changes until acceptance and owner approval.
6. For production, configure studio.primereachexporters.in as a Pages custom domain and add the required CNAME at the authoritative DNS provider. Preserve existing website, MX, SPF, DKIM and DMARC records. Change only the approved subdomain. Configure production-specific D1 and OAuth credentials.

## Data and security architecture
D1 is the transactional CRM database (leads, accounts, contacts, deals, activities, permissions, sessions, template versions and audit). Google Sheets remains the intended master-data and original PI template source; Google Drive stores private issued PDFs; Gmail API sends authorized email. Avoid dual writable copies of the same record: establish stable IDs and explicit one-way sync or a defined source of truth. D1 schema does not yet connect to Google APIs. Existing Apps Script invoice calculations and template adapters are reference code to migrate, not an anonymous privileged endpoint.

Google login requests only openid/email/profile. Sending or reading Gmail needs a separate explicit mailbox authorization flow, encrypted refresh-token storage, scope minimization, revocation and server-side sender permissions. Shared mailbox authorization is distinct from personal mailbox authorization. Do not share passwords or allow arbitrary From addresses. Gmail read/compose scopes can trigger additional OAuth verification and security assessment requirements; confirm before public release. No automatic sending in this slice.

Original HTML email templates must be migrated from the root index.html without visual redesign. Preserve their exact HTML rendering behavior, sanitize editable content and sandbox previews. Version and snapshot published templates. Original PI layouts are in the existing workbook; use copies, never overwrite source templates. Enhanced designs and visual editors are future modules. Prior issued PDFs and sent content must be immutable.

## Acceptance gates
- Unauthorized, deactivated and non-allowlisted accounts denied; OAuth state replay rejected; wrong origin and cross-role API access rejected; session expiration and logout verified.
- Sales cannot read or update another user's lead; admin/manager can; archive preserves record; stale edits rejected; audit row written only for successful change. Test concurrent requests and D1 transaction behavior.
- Test mobile and desktop layouts, keyboard navigation, screen readers, drawer focus, error handling and dark mode.
- Test production build, CSP, Google OAuth consent, Cloudflare deployment, backup/restore and rate limits before adding real data. Add pagination, rate limiting and admin revocation before production.
- Future Gmail tests: send to owner's test mailbox only after explicit approval; compare original HTML and rendered screenshots in Gmail and Outlook; confirm MIME HTML, text fallback, inline images and PDF attachments.
- Future PI tests: all three original layouts, enhanced layouts, line count, tax, charges, currency, unique numbers, revisions, PDF/image and permissions.

## Roadmap
1. Foundation and leads (current source implementation; validation pending).
2. CRM account/contact CRUD, lead conversion, ownership, configurable pipelines, deals/Kanban, tasks, calendar and timeline; server-side search/pagination, duplicate handling, imports and exports.
3. Team admin, granular role/record/field permissions, audit viewer, approval flows, secure secrets and integration configuration.
4. Preserve Email Studio visual builder and HTML templates; template versioning, shared and personal mailbox authorization, branded drafts/send, email history and opt-in sync.
5. Master data, all three PI layouts and enhanced designs, editable versioned templates, PDF/image generation, numbering, revisions, charges, multi-currency, deal-linked quotes and approvals.
6. Orders, dispatch, follow-up workflows, configurable triggers, queues, retries, deduplication, unsubscribe/consent and delivery controls.
7. Reports, sales targets, forecasting, pipeline analytics, custom fields/views, website lead capture, Calendar/Contacts integration, webhooks, API keys with scopes, WhatsApp Business and other integrations where authorized and supported.
8. Security review, automated tests, backups, monitoring, staging user acceptance, then approved production cutover.

Premium CRM parity is a long-term target, not a claim of completeness. External integrations may require paid accounts, provider approval or separate configuration. Existing live Email Studio and website stay unchanged until the replacement is accepted.
