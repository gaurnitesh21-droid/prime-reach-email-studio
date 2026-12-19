# Staging, security and recovery runbook

Status: development branch only. This is a release checklist, not evidence that Cloudflare or Google accounts are configured. Do not merge PR #1 or #2 or modify the existing website until acceptance.

## Isolated staging

**Repository visibility check:** the existing repository is public. Do not change its visibility in place because the legacy GitHub Pages app may depend on it. Before connecting real data, create a separate private Business Studio repository with the reviewed source, configure Cloudflare against that repository, and confirm the old site still works. Existing public Git history cannot be made secret retroactively; review it for any exposed credentials and rotate if necessary. No real credentials or database exports belong in either repository.

1. Create a **separate** Cloudflare Pages project, for example prime-reach-studio-staging, with a stable HTTPS pages.dev origin. Connect the private source repository, select business-studio-crm, root business-studio, build npm run build, output dist, Node 22. Disable public preview deployments of other branches or protect them with Cloudflare Access. The app's exact-origin check intentionally rejects alternate preview hostnames.
2. Create a new D1 database dedicated to staging. Bind it as DB in the staging Pages environment. Copy wrangler.example.toml to a local ignored wrangler.toml, set name, exact APP_ORIGIN and staging database ID. Inspect the selected account/database ID before any remote command. Apply migrations 0001–0008 in order to the staging database only. Migration 0008 intentionally deletes preexisting sessions; no business rows are deleted.
3. Create a separate Google Cloud OAuth web client with staging redirect URIs:
   - APP_ORIGIN/api/auth/callback
   - APP_ORIGIN/api/mail/oauth/callback
   - APP_ORIGIN/api/integrations/oauth/callback
   Configure external test users if personal Gmail is needed. Start with identity scopes only. Enable Gmail, Calendar, People, Sheets and Drive APIs only as each integration is tested. Verify Google consent, scope requirements and any verification/security assessment before broader release.
4. Set APP_ORIGIN and GOOGLE_CLIENT_ID as server-side variables, GOOGLE_CLIENT_SECRET as a secret. Bootstrap one explicitly approved admin email with a new UUID in D1; no default passwords or domain-wide access. Add synthetic test identities by role. Keep Gmail, Drive and intake credentials unset until their separate acceptance steps. Use a dedicated test workbook copied from original PI templates and a private staging Drive folder; never write to the original workbook.
5. Generate separate 32-byte random base64 MAIL_TOKEN_KEY and INTEGRATION_TOKEN_KEY (for example openssl rand -base64 32). Keep keys in Cloudflare secrets and an approved secure recovery vault, not GitHub, logs, chat, or screenshots. Never reuse staging keys in production. PI_GOOGLE_REFRESH_TOKEN is a secret; PI_TEMPLATE_ID and PI_FOLDER_ID are server-side variables. LEAD_WEBHOOK_SECRET is an independent secret, LEAD_WEBHOOK_OWNER_ID is an explicit staging CRM user. Relay and Turnstile setup remain optional and separate.
6. Confirm only the stable staging hostname can access APIs, HTTPS is enforced, API responses are private/no-store, and the legacy editor remains sandboxed. Test real Cloudflare D1 migrations and transactions, Google callbacks, Chrome/Safari mobile and desktop. Use synthetic customer/product/bank data; send only to explicitly approved test recipients and only after approval. Keep staging isolated from real mailbox automation.
7. Record each acceptance result and owner approval. A successful build or mock browser run is not a production sign-off.

## Security controls and limitations

- 30-minute idle timeout (last-seen writes coalesced to one per minute), 8-hour absolute session limit, hashed session tokens and Secure/HttpOnly/SameSite=Lax cookies. Activity means authenticated API traffic; a static screen does not keep a session alive. Session expiry may discard unsaved edits. All-device signout revokes app sessions and pending linked OAuth flows, not the Google account or already-issued external API tokens.
- Fixed-window throttles: 20 login starts and 40 login callbacks per 10 minutes per Cloudflare IP pseudonym; 120 authenticated mutations/minute/user, including 20 mail delivery attempts/minute/user. These are initial conservative defaults, not abuse-proof DDoS controls; NAT can share login limits and window boundaries allow bursts. Use Cloudflare WAF/rate limits as available, especially for unauthenticated intake and expensive reads. No raw IP stored; bucket IDs are hashed and expired buckets cleaned on first hit in a new window.
- 8 MiB bounded JSON body for authenticated mutations (existing mail attachments limited to 5 MiB decoded). Signed intake has its own 16 KiB cap and HMAC/replay controls. Same-origin mutation checks and fetch metadata reject browser cross-origin API access; OAuth GET callbacks and signed intake have explicit exceptions. Security headers apply to every API response, with a narrowly scoped same-origin sandbox exception for the legacy email editor.
- All-device logout, team deactivation and role changes revoke sessions. In-flight requests cannot be recalled. Permission checks are server-side per request. Recheck grants and credentials before each sensitive action; no arbitrary From address. External authorization revocation must be done in Google as well as local disconnect where needed.
- Dependency audit reports are evidence, not certification. Resolve or explicitly document every high/critical production finding, review transitive dependencies, commit a reviewed lockfile and use npm ci before release. No secrets in source or CI artifacts. Restrict repository and Cloudflare access; require MFA and review changes.
- Remaining review: live OAuth and D1 concurrency, provider timeouts and quotas, CSP in actual Pages responses, sandboxed editor messaging, accessibility/visual comparison, template parity, actual PDF pagination, permission matrix including cross-owner data, recovery drill, and provider-specific API verification. No external penetration test has been performed.

## Recovery and incident response

Suggested initial operational targets (owner to approve): recovery point <=24h, recovery time <=4h. These are targets, not measured guarantees.

- Before migration/cutover: record the D1 database ID, migration versions, UTC timestamp and D1 Time Travel bookmark where available. Check current retention on the selected Cloudflare plan. Export a logical backup using wrangler d1 export against the explicitly selected database; confirm command flags for installed Wrangler version. Never store SQL exports in the repository or unencrypted shared folders. Encrypt at rest, restrict access, retain according to approved policy. Backups contain customer records, bank details, mail metadata, encrypted credentials and session material.
- Separately protect original Google Sheets templates, private Drive invoice files, encryption keys, and the Git commit/configuration. D1 and Drive backups must be reconciled using invoice IDs and PDF hashes. Google provider credentials are not recovered by database export alone.
- Test restoration into a NEW isolated database, not the live database: apply/import the backup, verify schema, foreign_key_check, integrity_check, row counts, invoice PDF hashes, permissions, order balances, and revision history. Revoke restored sessions, clear pending OAuth flows and request buckets before enabling access. Keep external integration secrets disabled until reconciliation. Do not replay uncertain Gmail sends, pending webhooks or provider actions automatically. Reconnect/rotate credentials if exposure suspected.
- On incident: stop affected integration or deployment, revoke sessions and provider grants as appropriate, rotate secrets, preserve restricted evidence, assess impact, restore in isolation, reconcile external actions and obtain owner approval before cutover. Document recovery time and actual data loss.
- Production cutover only after owner approval: separate production Pages/D1/Google OAuth/secrets, approved migration/import, test production login with owner, then configure studio.primereachexporters.in and the required CNAME at authoritative DNS. Do not change apex, www, MX, SPF, DKIM or DMARC records. Existing Email Studio stays available until replacement acceptance. Roll back app deployment independently from database; do not blindly reverse schema or restore over newer transactions.

## Acceptance record

| Gate | Evidence required |
| --- | --- |
| Build / unit / API tests | Successful CI for exact release commit |
| Browser smoke | Synthetic desktop/mobile screenshots; manual visual and accessibility checks |
| Identity and access | Real staging OAuth; denied non-allowlisted users; all roles; logout and deactivation |
| Commercial integrity | All three original PI layouts, enhanced variants, exact totals, revisions, PDF hash, order/dispatch ledger |
| Email | Original branded template parity, explicit test recipient, draft/send/attachment, shared mailbox grants |
| Integration | Test Calendar/Contacts/Drive/relay only when authorized; verify external records |
| Recovery | Restore rehearsal on isolated staging backup and measured RPO/RTO |
| Dependencies and security | Reviewed lockfile, audit disposition, secret scan, live headers, rate limits |
| Owner sign-off | Explicit approval before production DNS and real data |
