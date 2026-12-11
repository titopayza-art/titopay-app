# Local test harness for the live package

`ticketroom/live/public_html/` is the package that runs on ticketroom.co.za
(Afrihost, PHP 8 + SQLite). This folder runs a fresh copy of it locally, makes
the first owner, seeds test data and smoke-tests it in Chromium. Nothing here
changes `live/public_html`.

| File | What it does |
| --- | --- |
| `router.php` | Router for `php -S` that mirrors `public_html/.htaccess` and `api/.htaccess`: clean addresses to `.html` pages, `/api/*` and `/media/*` to `api/index.php`, 301s for moved addresses, `/x.html`, `/index` and stray trailing slashes, 403 for `data/`, `tr-app/`, `tr-data/`, `maintenance.on`, hidden files, `.md/.sql/.sqlite/.zip/...` and `START-HERE.txt`, `404.html` for anything else, maintenance mode through `index.php`, and the same response headers (CSP etc.). It sets `HTTPS=on` (TLS is assumed to end in front of PHP), so `setup.php` and the `enforceHttps` redirect behave as on the host. |
| `serve.sh <port> <dir>` | Builds a fresh copy with `scripts/build-live.js` into `<dir>/public_html`, creates `<dir>/ticketroom-data` next to it (where `tr_data_dir()` looks), serves it, runs the first-owner ceremony and seeds. |
| `seed.js` | Test data through the site's own APIs (see below). Writes `<dir>/seed.json`. |
| `smoke.js <dir> [port]` | The Playwright smoke test. |
| `lib.js` | API client (cookie jar + CSRF token) and outbox/SQLite readers shared by the two scripts. |
| `TRIAGE.md` | The audit findings checked against the live code. |
| `run-all.sh [port] [dir]` | Serves a fresh instance, runs `smoke.js` and every suite in `tests/`, stops the server it started. Also `npm run test:live` in `ticketroom/`. |
| `tests/money.js` | Money regression tests (refunds, resale, payouts, test money, reconciliation); scenarios are built in the PHP CLI with `tests/money-lib.php`. Uses a Yoco mock on port 8790 (`TR_MONEY_MOCK_PORT`); `TR_ONLY=M10` runs one item. |
| `tests/ops.js <dir> [port]` | Operations and security regressions (O* and S* in TRIAGE.md): email lease and retries, backups, keys and data folder, cron, health, rate limits, uploads, emails. Uses SMTP stand-ins on 127.0.0.1:8800-8802 (and 8804 as a closed port); `TR_OPS_MOCK_PORTS=a,b,c,d` moves them. |
| `run-all.sh <port> <dir>` | Serves a fresh instance, runs `smoke.js` (TR_STRICT=0 by default) and every suite in `tests/`, then stops the server it started. |
| `tests/tickets.js <dir> [port]` | Regression tests for the ticket, checkout and gate fixes (T1-T14, P1 (a) and (b)), and "Can't go?" (T15-T18: hand back a free ticket, the buyer asks for a refund, only the buyer can, the dialog). `TR_ONLY=T6` runs the tests whose name starts with that. |
| `tests/ux.js <dir> [port]` | UX and copy: a crawler over every portal page (public site, /account, /organisers, /admin, /scan gate and box office, /pos, /retail partner and counter, signed-out sign-in boxes) at 390x844 and 1366x900 that fails on console or request errors, sideways scroll, text contrast under 4.5:1, em dashes or exclamation marks, raw codes or JSON, empty cards, repeated ids, lower-case badges, phone tap targets under 40 px, strips with no "more" cue, wrong plurals and (in portals) money without cents; then one test per U item and N2. It sets up its own vendor and till, door staff, retail partner and draft event. `TR_ONLY=U4` runs one item; `TR_UX_SHOTS=<folder>` saves each portal's main page; the full crawl report goes to `<dir>/ux-crawl.txt`. |
| `tests/verifynow.js <dir> [port]` | VerifyNow electronic organiser checks (KYC/KYB): Integrations card, POPIA consent, background checks with pass / review / fail, admin review, payouts gated by the bank check, webhook signatures, idempotent retries, 429, no credits, nothing secret in logs. Starts `mock-verifynow.js` on 8805 (`TR_VN_MOCK_PORT`) and points the instance at it through `config.php` (`verifynow.baseUrl`, test-only). |
| `tests/testevent.js <dir> [port]` | Admin > Test event (TE1-TE9): create (staff only, audited), never listed publicly, signed-in and guest booking with TEST EVENT on pages, emails, My tickets and the saved image, transfer and waitlist, the gate (event team and the admin at `/scan?test=<id>`) admitting with TEST EVENT, practice scans / practice tickets / reset scans, KPIs and admin lists unchanged, complete delete that cannot touch a real event, and the 7-day auto delete. `TR_JOURNEY_DIR=<dir>` also saves numbered 390x844 screenshots of the journey. |
| `tests/team.js <dir> [port]` | Event teams and Team activity (TM1-TM8): a TicketRoom admin adds, changes and removes event staff with every permission combination (organiser's rules, invites and emails, audited as TicketRoom, "Added by TicketRoom" for the organiser, staff accounts refused); scan, wristband, top-up and box office permissions enforced at the API; support refused; every action type (all scan refusal reasons, offline scans sent later by someone else, wristbands, top-ups with an undo, a cash-out, box office cash and card sales) attributed to the right person with totals that match the desk cash-up and box office shifts; timeline filters; the CSV matches the view and is audited; another organisation refused; the admin and organiser pages at 390 and 1366 px. No mock ports. |
| `tests/cashless.js <dir> [port]` | The cashless loop over the web API (C1-C7): card top-up (sandbox) only with a ticket, a wristband registered by the event team and linked by the attendee with its codes, a stall with a till and a menu item, a tap that pays (sent twice, charged once; over the balance, declined), the till's balance check, a lost band declined at once, and the unused balance refunded once the event is over. Works on its own copy of the paid event. |
| `tests/attendees.js <dir> [port]` | Who's coming (A1-A6): guest names on each ticket of an order, the buyer keeping one, a guest with an email sent their ticket to accept, wrong lists refused, the buyer's own email ignored, "names required" enforced, nothing sent when transfers are off, and the organiser switch. |
| `tests/guestcodes.js <dir> [port]` | VIP and guest codes (G1-G8): single-use codes for a hidden ticket type, the type kept off the public page, unlocked at R0 with no fees, limited to the code's tickets, discounting only its own ticket, refused once used or disabled, and only one winner when the same code is sent at once. |
| `tests/reports.js <dir> [port]` | Organiser reports and the 5-day sales update (R1-R7): every event report as a CSV with a byte-order mark, test orders left out, formula cells made safe, team-only and audited downloads, the all-events report, one update per 5-day slot to the owner with sold, left, pace and advice, a clean email, and the on/off switch. |
| `tests/print.js <dir> [port]` | Printing as one document (PR1-PR3): "Print all" puts every ticket of an order in one document, one ticket per page with nothing else from the screen; a single Print prints only that ticket; the printed ticket is visible with its code and QR. |
| `tests/analytics.js <dir> [port]` | Website visitors (AN1-AN7): home, event and ticket page visits counted with source, campaign and device and no IP kept; one visitor per browser per day; bots, do-not-track, Global Privacy Control and analytics turned off not counted; order links cut to /orders; staff-only site figures; the organiser's event visitors and share who bought; the admin page and Visitors card without errors; visitors in the 5-day sales update. |
| `tests/poster.js <dir> [port]` | Changing the poster of a live event (PO1-PO7): shows at once with no review, listed for staff and audited; another organiser's image or event and cancelled events refused; blocked while a change request also changes the poster; staff mark it fine or put the earlier poster back (organiser emailed, refused after a newer change); the earlier poster kept from clean-up; the Poster card and admin list on screen without errors. |
| `tests/optin.js <dir> [port]` | TicketRoom's own email list from checkout (OP1-OP4): an unticked "other great events on TicketRoom" box beside the organiser's boxes; ticking it adds the buyer to Subscribers (from Checkout) with the consent recorded; not ticking adds nobody; no in account settings takes them off. |
| `tests/orgotp.js <dir> [port]` | Organisers always sign in with an emailed code (OT1-OT4): no session from the password alone, wrong code refused, one use only, cannot be turned off, customers unaffected |
| `tests/orgalert.js <dir> [port]` | New organiser sign-up alerts (OA1-OA3): emailed to the address under Settings, Support contact; bad addresses refused; blank turns them off; none for an email that already has an account |
| `tests/pdfmail.js <dir> [port]` | Tickets as a PDF in the order email and the scanner set-up email (PM1-PM5, PM2b): attached and mentioned, one A4 page per ticket with QR codes that scan back (pdftoppm and zxing-cpp where installed), the page in the ticket design (logo, labels, venue once, spaced code), multipart/mixed delivery, scanner steps about 3 days before (once), and the admin switch |
| `tests/social.js <dir> [port]` | Social posts in the admin portal (SO1-SO4): event details for posts (link, lowest price, free; staff only), three posts downloading as full-size PNGs with no errors, the caption, and TicketRoom's own marketing posters (five templates, four sizes including an A4 print poster, the link and clean words) |
| `tests/icons.js` | Real icons, never emojis (IC1-IC2): every side-menu link in every portal has its own line icon, and no emoji appears in any screen, page or email template |
| `tests/overview.js <dir> [port]` | The admin Overview (OV1-OV3): staff only, periods of 7, 30, 90 or 365 days with a row per day; a live sale shows in sales, orders, tickets, earnings, today, the day's bar, top events, cities, coming up, latest orders, online sales and money owed to organisers, and a test-mode sale does not (rolled back); every section shows without errors and the chart switches between sales, orders and visitors, per day, week and month. |
| `tests/gemini.js <dir> [port] [mockPort]` | AI Chatbot with Gemini (GM1-GM12): off by default; South Africa's 11 official languages (greetings, thanks and help answers in the person's language without AI, the language rule and the picked language in Gemini's instructions, the picker in the chat); the key saved under Integrations (encrypted, header only), Test connection, wrong key and unknown model; events, prices and availability only from TicketRoom's published listings, shown as cards; the secure tickets panel and hand-over to the team; no email, phone, ID, card or order numbers sent or stored; rule leaks held back (also mid-stream), functions never offered, SQL and bad dates refused; streamed answers; quota, outage and timeout fall back to the knowledge base and it rests after three failures; daily limit; the emergency stop (admin or support, only an admin restarts it); the admin page and the phone chat in a browser; the connection check (six steps with timings, a wrong key, Gemini on only after a pass, IPv4 only, retry after a short wait, a log without the key or questions). Starts `mock-gemini.js` on 8806 (`TR_GEMINI_MOCK_PORT`) through `config.php` (`gemini.baseUrl`, test-only) and leaves AI off afterwards. |
| `tests/security.js <dir> [port]` | Staff two-step sign-in and the Security card (SC1-SC7): an authenticator app set up with a QR key and a first code (secret stored encrypted), sign-in asking for the app's code instead of an email (wrong and repeated codes refused), the switch needing the admin's password and their own two-step and listing who has not set it up, staff without two-step limited to setting it up, an admin reset signing the person out, the hidden trap field on public forms, and Cloudflare Turnstile (keys write-only, tokens checked by a stand-in on 8796 via `config.php` `turnstile.verifyUrl`, test-only; only the site key public). Leaves staff on emailed codes for the other suites. |
| `tests/devices.js <dir> [port]` | Linked devices and hardware readers (DV1-DV8): a device for the gate and top-up desk with a one-time pairing code and QR, a wrong code refused and the right one working once, scans and top-ups under the device's name and counted for the organiser, nothing else reachable by the device, a session lasting to the day after the event with no idle timeout, a new code or unlinking signing it out at once, and reader input (hex with or without colons, decimal, reverse byte order, long-range RFID, ticket QR codes and typed codes) converted as the server reads it. Works on its own copy of the paid event. |
| `tests/extras.js <dir> [port]` | WhatsApp tickets, add-ons, reserved seats and the venue map (X1-X14): WhatsApp in practice mode instead of an SMS; the Business API template (a stand-in on 8795, `TR_EXTRAS_MOCK_PORT`, through `config.php` `whatsapp.graphBase`, test-only) and a number not on WhatsApp failing without retries; extras set up, quoted with no fee or discount, held, sold, sold out, released, handed over at the gate and refunded with the last tickets; seat sections, picked seats on the tickets, a taken seat refused, best available side by side, blocked seats and the seat at the gate; the SQLite upgrade of the message queue; wedge blocks with rows of different lengths, blocks placed, turned and curved over the venue plan, and a seat map copied to another show (only from the organiser's own events). Works on its own copies of the paid event. |
| `tests/wallet.js <dir> [port]` | Apple Wallet and Google Wallet (W1-W11): makes a throwaway certificate chain with openssl and a fake Google service account, saves them in Admin > Integrations, then checks hidden buttons until set up, write-only encrypted secrets, the Test button, the .pkpass (files, pass.json design and colours, manifest hashes, signature verified with openssl, WWDR included), the Google JWT, other people's tickets refused, buttons per device and on the order page, the Apple pass web service, and voiding after a transfer and a refund. Google and Apple push stand-ins on 8820 and 8821 (`TR_WALLET_MOCK_PORTS=a,b`). |
| `tests/app.js <dir> [port]` | The site as a phone app (A1-A9): the manifest and its icons, shortcuts and iOS tags on every page; the service worker's per-build shell cache with My tickets (QR from the saved wallet) and the gate reopened offline; the bottom tab bars (customer, organiser, admin) with the transfer badge and More as a bottom sheet, and the side menu on a computer; 44 px tap targets; the full-screen scanner (slim header, sticky counts, Scan opens a fake camera, a stand-in BarcodeDetector reads a ticket, the ADMIT / refusal flash with vibration, then back to the camera, counts up); layout shift; the one-time home-screen offer; swiping tickets, the brightness hint and pull to refresh; placeholders, fades (none with reduced motion) and toasts above the tab bar. `TR_ONLY=A5` runs one item. |
| `tests/vendors.js <dir> [port]` | Vendors & POS for organisers (V1-V9): the Add vendor dialog (a bottom sheet on phones) makes the vendor, invites its contact as vendor manager and registers the first till with a one-time key and Copy button, all or nothing; the list's staff, tills, menu items, sales and commission ("No commission" at 0) and KPIs; menu management by owners and managers with the till's rules (finance reads, viewer, marketing and vendor cashiers refused); Request settlement only when money is owed after the event; Wristbands & desk as its own tab; cashless off (a draft switches on, a live event sends a change request); every vendor section on phone and desktop; the admin event page's vendor list and rate; upgrade 55. No mock ports. `TR_VEND_SHOTS=<folder>` saves screenshots. |
| `mock-verifynow.js <port> <key>` | Local stand-in for the VerifyNow API with its documented sandbox behaviour (inputs ending 90 / 91, 2-second repeat 429, scenario header, signed bank webhooks, job polling, idempotency, credits). Tests only. |
| `mock-gemini.js <port> <key>` | Local stand-in for Google's Gemini API (`generateContent`, `streamGenerateContent?alt=sse` and the model lookup): checks the `x-goog-api-key` header, answers with function calls by question, and can leak the rules, call a function never offered, send SQL or a bad date, answer slowly, run out of quota, fail, or fail every other try. Tests only. |

## Run it

```sh
export TR_TEST_ADMIN_PASSWORD='...'          # 14+ characters, never committed
# Serve in the foreground (Ctrl-C stops it):
ticketroom/live/dev/serve.sh 8640 /tmp/tr-live
# ...or return once seeded and leave it running:
TR_DETACH=1 ticketroom/live/dev/serve.sh 8640 /tmp/tr-live
kill "$(cat /tmp/tr-live/php.pid)"           # stop it (only the PID serve.sh started)

# Smoke test (Playwright from ticketroom/node_modules; set NODE_PATH if it is elsewhere)
node ticketroom/live/dev/smoke.js /tmp/tr-live 8640
TR_QUICK=1  node ticketroom/live/dev/smoke.js /tmp/tr-live   # one width, two pages per portal
TR_STRICT=1 node ticketroom/live/dev/smoke.js /tmp/tr-live   # known live issues fail the run too
```

Open <http://localhost:8640>. Use `localhost`, not `127.0.0.1`: the site's
same-origin check compares the browser's Origin with `baseUrl`, and the
session cookie is `Secure` (browsers allow that on `localhost` only).
Chromium defaults to `/opt/pw-browsers/chromium-1194/chrome-linux/chrome`
(override with `TR_CHROME`).

## What serve.sh sets up

1. `<dir>/ticketroom-data/config.php`: `baseUrl` and mail mode `log`, so email
   is recorded in the `message_outbox` table and never sent.
2. The first-owner ceremony exactly as `setup.php` requires: a random 48-character
   `ticketroom-data/bootstrap-secret`, then a POST of the form with an `https`
   Origin that matches `baseUrl` (which is `https://localhost:<port>` for that one
   request and `http://localhost:<port>` afterwards). Owner:
   `hello@ticketroom.co.za`, password from `TR_TEST_ADMIN_PASSWORD`.
   `setup.php` deletes the secret on success; serve.sh checks it did.
3. `seed.js`, through the same calls the pages make:
   - the admin signs in with password + the emailed staff code (read from the outbox)
     and switches payments to the TicketRoom sandbox
     (`POST /api/admin/integrations/payments/sandbox`, the Integrations button);
   - an organiser signs up (`/api/organiser/signup`) and a customer signs up
     (`/api/auth/register`); both confirm the link from their outbox email;
   - the admin approves the organisation; the organiser saves "About you" (a valid
     generated SA ID number), signs the organiser terms and uploads an ID document;
     the admin approves the document;
   - two events with generated posters (no real artists): a free one starting in
     about 3 hours (inside the gate's 12-hour admission window, so `/scan` admits)
     and a paid one (R150) in 3 weeks; both submitted and published.
   Accounts (random passwords for organiser and customer) go to `<dir>/seed.json`.

## What smoke.js checks

- Public pages (home, both event pages, ticket page, sell, help, terms, contact),
  each portal's sign-in through its own sign-in box (admin with the emailed code),
  and each portal's main pages, all at 390 px and 1366 px. A page fails on a
  console error, an unexpected failed request or HTTP error, or sideways scrolling.
- A paid checkout as the signed-in customer through the sandbox payment page
  (order `paid`, ticket marked TEST), and a free checkout as a guest.
- The organiser scans the free ticket at `/scan` by typed code (ADMIT, then
  ALREADY SCANNED; ticket `used` in the database).
- Portal separation (P1 in TRIAGE.md): which sign-in boxes refuse which accounts,
  every session on every portal page, two tabs in one browser, one person with a
  customer and a scanner role, header links, cross-portal API calls, and the
  scanner's dark theme in its sign-in dialog.

Problems that are in the live code and recorded in `TRIAGE.md` are printed as
`KNOWN` with their triage ID and do not fail the run (unless `TR_STRICT=1`).
Screenshots of failures go to `<dir>/smoke-shots/`.
