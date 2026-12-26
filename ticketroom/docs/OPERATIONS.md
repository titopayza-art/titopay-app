# Deployment, rollback, monitoring and incident response

> Nothing has been deployed. These are instructions for TitoPay's team. Do not change DNS, Cloudflare or production hosting without explicit approval.

## Hosting requirements

TitoPay's PWA is static hosting on Afrihost. **TicketRoom needs a Node.js runtime and PostgreSQL**, so it cannot run on the same static host. Options, in order of preference:

1. The same platform that runs `api.titopay.co.za` (not visible from this repo). A separate service, separate database, same operational tooling.
2. A small VM or container platform in a South African region (data residency): 2 vCPU / 4 GB for the app, plus managed PostgreSQL 16 with PITR backups. Indicative cost is in the R1,500–R4,000 per month range depending on provider and backup retention. **Get a quote before committing.**

## Database roles (required)

```sql
CREATE ROLE ticketroom_owner LOGIN PASSWORD '…';           -- runs migrations; owns tables
CREATE DATABASE ticketroom OWNER ticketroom_owner;
CREATE ROLE ticketroom_app LOGIN PASSWORD '…';              -- the running app
-- after `npm run migrate` as owner:
GRANT USAGE ON SCHEMA tr, sim_provider TO ticketroom_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA tr, sim_provider TO ticketroom_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA tr TO ticketroom_app;
-- ticketroom_app does not own tables, so it cannot DISABLE TRIGGER or ALTER them.
```

## First deployment (staging first, always)

```bash
git checkout claude/ticketroom-platform && cd ticketroom
npm ci --omit=dev                                  # exact versions from package-lock.json
cp .env.example .env && $EDITOR .env               # real keys from the secret manager
DATABASE_URL=<owner url> npm run migrate           # deliberate step, not on boot
NODE_ENV=production DATABASE_URL=<app url> node server.js    # behind a process manager
curl -s https://staging.ticketroom.co.za/api/health
```

Put Cloudflare or another reverse proxy in front: TLS, `TRUST_PROXY=true`, WAF and rate rules on `/api/auth/*`, `/api/webhooks/*` and `/api/pos/*`. Serve on `ticketroom.co.za` only after the staging sign-off.

Do **not** run `npm run seed` in production. It refuses to run when `NODE_ENV=production`.

## Releases and rollback

1. Take a database snapshot (PITR marker) before every release.
2. Migrations are additive where possible. Every migration has a `.down.sql`.
3. Deploy the new build to staging, run `npm test` and `npm run test:ui` against it, then promote.
4. **Rollback the app:** redeploy the previous build. It stays compatible unless the release contained a migration.
5. **Rollback a migration:** `DATABASE_URL=<owner url> npm run migrate:down -- 1`. ⚠ Down migrations **drop tables and lose data**. In production, prefer roll-forward fixes. Never revert `003` (the ledger) after real transactions exist. Restore from the snapshot instead, and reconcile against the provider.
6. **Remove TicketRoom completely from the repository:** `git rm -r ticketroom .github/workflows/ticketroom.yml`. TitoPay is unaffected because no TitoPay file was changed.

## Environment variables

See `.env.example` (every variable, with no real values). Production refuses to start if any key (`QR_SIGNING_KEY`, `TAG_PEPPER`, `DATA_ENCRYPTION_KEY`, `LINK_SIGNING_KEY`, `SIM_PROVIDER_WEBHOOK_SECRET`) or `DATABASE_URL` is missing. It also refuses `PAYMENT_PROVIDER=simulated` unless explicitly allowed.

⚠ Rotating `QR_SIGNING_KEY` invalidates every issued ticket QR, and rotating `TAG_PEPPER` orphans every registered tag. Both need key-versioning support before rotation (not built). `DATA_ENCRYPTION_KEY` rotation needs re-encryption of `organisers.bank_account_enc`.

## Backups

* PostgreSQL PITR with ≥ 30 days retention, plus a nightly logical dump to separate storage.
* `UPLOAD_DIR` (event images) backed up nightly.
* **Restore drill:** before the pilot, restore to a scratch instance, run `npm run migrate` (no-op), then `GET /api/admin/reconciliation` (ledger integrity) and `GET /api/admin/audit/verify`. **Not yet performed.**

## Monitoring and alerts

| Signal | Source | Alert when |
|---|---|---|
| Liveness | `GET /api/health` (checks DB) | 2 consecutive failures |
| Ledger balanced | `/api/admin/dashboard` → `ledger.balanced` | Ever false (page immediately) |
| Provider clearing check | same → `ledger.clearing[].ok` | false |
| Audit chain | `/api/admin/audit/verify` (daily) | `ok: false` |
| Webhook failures/rejections | `ops.webhook_problems` | > 0 in 15 min |
| Stale pending payments | `ops.stale_payments` | > 0 for 30 min |
| Paid but unfulfilled orders | `ops.unfulfilled` | > 0 |
| Failed refunds | `ops.refunds_failed` | > 0 |
| Reconciliation exceptions | `ops.recon_exceptions` | > 0 after the daily run |
| Message failures | `ops.messages_failed` | > 10/hour |
| 5xx rate | proxy logs (`[error] <request id>` in app logs) | > 1% over 5 min |
| Terminal heartbeat | `terminals.last_seen_at` | Active terminal silent > 10 min during an event |

The dashboard endpoint needs a platform session. For an external monitor, add a token-protected `/api/ops/status` (not built) or poll the database directly.

## Running TicketRoom alone

The admin portal is built so one person can run it. Nothing below needs a second person, and nothing moves money without that person's click.

* **Every morning:** read the Autopilot summary email (after 7am, to admins). It gives yesterday's paid orders, TicketRoom fees and refunds paid, what Autopilot did, what waits for a person, and the money waiting. On Mondays it adds team checks: anyone without two-step sign-in, and anyone who has not signed in for 30 days or more.
* **Refunds:** Autopilot checks each refund waiting for finance and marks it *Looks right* (every check passed) or *Needs a look*, with the reasons. The checks: the event was cancelled or the buyer asked from their own account; the refund is not more than the buyer paid, with earlier refunds; no other refund for the order is waiting; it was asked for before the event started; the buyer has not had two or more refunds in 90 days; it is not above R5,000; goodwill, undelivered and stall-sale refunds always need a look. *Approve the N that look right* approves only those. Autopilot never approves a refund itself.
* **Payouts:** the same marks. The checks: the organiser is verified, their available balance covers the payout, it goes to the same bank account as their last paid payout, and no refunds on their events are waiting. A first payout, or a changed bank account, always needs a look: phone the organiser on a number you already have before you pay.
* **Large cash-outs** (at or above the two-person amount): with no one else in finance, approve it, then approve it again at least an hour later. The audit log marks the second approval as solo.
* **When you hire:** add the person under Staff & roles with only the roles they need, and fill in their staff file (job title, start date, phone, emergency contact, notes). Only admins see staff files; the audit log records which fields changed, never what they say. When someone leaves, untick all their roles: they are signed out straight away. Once a second person has the finance role, refunds and large cash-outs go back to needing two people.
* **Calendar** (admin portal): South African public holidays for any year (a holiday on a Sunday is also observed on the Monday), events by day, the busy months, and customers' birthdays. Holidays the government adds for one year only, such as an election day, are not known in advance.
* **Birthday wishes:** off until you switch them on under Calendar. Then each customer who added a birthday (day and month only, under Account, Settings) gets one email on the day after 9am, once a year. Leap-day birthdays are wished on 28 February in other years. The email says how to stop it; removing the birthday stops it. No discount or credit is attached.
* **Not covered:** payroll, leave balances, PAYE and UIF. Use payroll software or an accountant for those.

## Incident response

| Incident | Immediate action | Then |
|---|---|---|
| Suspected double charge | Check `payments` and `pos_sales` by reference. Duplicate keys are impossible by constraint. Look for two distinct requests. | Refund through the normal maker-checker flow. Note in the case. |
| Provider outage | POS shows "offline — cannot confirm". Checkout errors with "nothing charged". | Pending orders are not expired while the provider is unreachable. Run a reconciliation after recovery. |
| Webhooks not arriving | Admin → Payments → "Re-check" queries the provider directly | Fix the provider notify URL or firewall. Run reconciliation. |
| Lost or stolen terminal | Organiser or admin: suspend the terminal | Register a new terminal. Review that terminal's `pos_sales`. |
| Cloned or abused tag | Block the tag (desk, support or admin) | Review `tag_events` and `pos_sales` for the tag. Refund the attendee if fraudulent. |
| Ledger unbalanced or audit chain broken | **Stop financial operations** (suspend events, POS terminals) | Preserve the DB snapshot. Investigate who had owner-level DB access. |
| Data breach | Follow TitoPay's breach procedure. POPIA s22 requires notifying the Information Regulator and affected persons "as soon as reasonably possible". | Rotate keys, revoke sessions (`UPDATE sessions SET revoked_at = now()`) |

Escalation contacts and on-call rota: **to be supplied by TitoPay**.
