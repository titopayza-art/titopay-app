# AskTito: Gemini AI integration (app side ready, v195)

**AskTito** is the customer-facing name of the TitoPay Assistant. Internal names (endpoints such as
`/v1/chatbot/*`, database identifiers, data attributes, storage keys, function names) are unchanged.

The PWA is ready for the AI upgrade. **Nothing changes for users until the API starts sending the new fields.**
The AI itself (Gemini key, model calls, redaction, function calling, limits, admin) is built on the TitoPay API,
following `GEMINI-AI-DIRECTIVE.md`. The app never talks to Google and never holds a key.

## Contract: `POST /v1/chatbot/messages` (unchanged request, extended response)

The request is exactly as before (`message`, `conversationId`, `clientMessageId`, `botMessageId`, `accountType`,
`channelProvider`). The response keeps `answer`, `needsEscalation`, `conversationId`, `status` and may add these
**optional** fields:

```json
{
  "answer": "You can send money from Send Money using a username, cellphone number or email…",
  "needsEscalation": false,
  "conversationId": "c_123",
  "status": "BOT_ACTIVE",

  "ai": { "enabled": true, "notice": "Answers are written by AI (Google Gemini). Never share your PIN, OTP or password." },
  "actions": ["send-money", "payment-request"],
  "cards": [
    { "title": "Send Money", "description": "Send to a username, cellphone number or email.", "meta": "No fee", "action": "send-money" }
  ],
  "accountCard": { "title": "Your wallet", "rows": [{ "label": "Available", "value": "R 12 847.50" }] },
  "feedbackToken": "opaque-token-for-this-answer"
}
```

| Field | What the app does | Limits |
| --- | --- | --- |
| `ai.enabled` | Shows the AI notice once per conversation (`ai.notice` or a default). | notice ≤ 220 chars |
| `actions` | Buttons under the answer. **Allow-list only** (below). Unknown ids, and services the user's account type cannot see, are dropped. | max 3 |
| `cards` | Information cards. If `action` is allow-listed, tapping opens that screen. | max 4; title 80, description 220, meta 80 |
| `accountCard` | The user's own data (balance, KYC or lock status…), built by the API for the authenticated user. **Never produced by Gemini, and never sent to Gemini.** Not saved in the chat memory. | max 6 rows |
| `feedbackToken` | Shows "Was this helpful? Yes / No" under the latest answer; posts to `/v1/chatbot/feedback`. | ≤ 200 chars |

All text is rendered as plain text (escaped). No HTML, markdown or links from the server are interpreted.

### Action allow-list

Buttons only **open** existing screens. Every payment still goes through the normal review, PIN and OTP steps.

- Services (shown only if visible for the account type and not disabled or coming soon):
  `top-up`, `withdraw`, `send-money`, `receive-money`, `qr-pay`, `payment-request`, `bill-split`, `send-gift`,
  `airtime-data`, `electricity`, `voucher`, `pay-bills`, `tip`, `learn`, `transactions`, `statements`, `payouts`,
  `refund`, `invoice`, `quote`, `proforma-invoice`, `tickets`, `ticketing`, `enterprise-distribution`.
- Special:
  - `lock-wallet`: the existing Lock Wallet flow, which asks for confirmation.
  - `profile-security`
  - `fica-verification`
  - `activity`
  - `customer-care`: the existing escalation panel (live chat, callback, wait).

## New endpoint the API should add: `POST /v1/chatbot/feedback`

```json
{ "feedbackToken": "opaque-token-for-this-answer", "helpful": true, "accountType": "personal" }
```

Any 2xx works. The app ignores failures, so the button works before the endpoint exists.

## Built into the app now (works with or without AI)

- **PIN / OTP / password / card guard.** If a message contains a PIN, OTP, verification code, CVV, a password or a
  full card number, it is **not sent**. The chat shows the message masked, warns the user, and offers
  **Lock my wallet** and **Profile & Security**.
- **Conversation memory for the session.** The bot conversation survives closing the chat (for example after tapping
  a button that opens a service). It is stored in `sessionStorage` (`titopay_assistant_transcript_v1`, last 40
  turns), has a **New conversation** button, and is cleared on logout and on session expiry. Account cards and
  feedback tokens are never stored.
- Live-agent conversations (`/v1/support/conversations/...`) work exactly as before and take priority over the memory.

## What the API team builds (summary of `GEMINI-AI-DIRECTIVE.md`)

1. Gemini on the server behind the existing `/v1/chatbot/messages`. Feature flag off by default, emergency stop.
2. Redaction before anything reaches Google: ID, card and bank numbers, phones, emails, OTPs, other users' handles.
3. Read-only function calling (catalogue, VAS catalogue, Learn articles, KYC requirements, security guidance,
   maintenance, public events), returning the `actions` / `cards` above. Never any write endpoint.
4. `accountCard` filled by the API itself for the signed-in user. The model only learns "card shown".
5. Admin: key (encrypted), model (Flash / Flash-Lite backup), limits, analytics, unanswered questions, kill switch.
6. Outbound HTTPS from the API host to `generativelanguage.googleapis.com:443`.

## AskTito in the app (v195)

- Header **AskTito**, tagline **Smart Payments. Simplified.**, welcome *"Hi there! Welcome to TitoPay. I’m AskTito,
  your digital payments assistant. How can I help you today?"*, placeholder **Ask Tito anything…**, security footer
  **Never share your PIN, password or OTP.**
- Quick actions with the existing service icons:
  - Add Money
  - Send Money
  - Withdraw Money
  - Check Fees: asks AskTito.
  - Buy Electricity
  - Airtime & Data
  - Payment Requests
  - QR Payments
  - TitoPay Business: asks AskTito.
  - Get Support

  Service actions appear only when the service is enabled and visible to that account type in the live catalogue.
- **Support escalation is a controlled write.** Get Support (or an escalation reply) shows the choices first. A ticket is
  created only when the customer taps one. While it is being created, the buttons are disabled, and a second tap is ignored.
  Every request carries `idempotencyKey` (equal to `clientMessageId`) that stays the same for that issue. The API must
  return the existing ticket for a repeated key. If a ticket already exists in the session, the app shows its
  reference instead of creating another.
- **Performance:**
  - a progress indicator ("AskTito is thinking", then "Still working on it" after 3 s);
  - a hard client deadline of 25 s for `/v1/chatbot/messages` (other API calls keep their 15 s);
  - the pending request is cancelled when the customer closes AskTito or starts a new conversation, and a late
    answer is never shown or saved;
  - payments and other screens are never blocked by AskTito.

## Requirements for the API (sections 10–14 of the directive)

- **Deadline:** keep the whole AI answer (all model attempts and function calls) under **20 s**, so the app's 25 s
  deadline is never the one that fires. First response target: under 3 s.
- **No mixing models mid-answer.** If Gemini fails after part of an answer was produced, discard it. Reply with the
  standard (non-AI) answer and `ai` omitted. Never stitch text from two models together.
- **Authorisation:** every `accountCard` and every action is authorised by the API for the signed-in user,
  independently of Gemini. Private account cards and their underlying data are never sent to Gemini.
- **Personal information:** do not rely on regular expressions alone (the app's guard is only a first line). Use
  structured detection on the server. Block or answer locally any message that cannot be reliably sanitised.
- **Logs:** never store raw, unsanitised prompts in AI logs.
- **Keys:** store the encryption key separately from the encrypted Gemini credential.
- **Network:** restrict outbound AI calls to approved Google endpoints (`generativelanguage.googleapis.com`).
- **Isolation:** keep public, customer, merchant and admin contexts strictly separate.
- **Confidentiality:** never reveal internal compliance, fraud-detection or security rules in answers.

## Public website (www.titopay.co.za): same engine, separate scope

The public site's code is not in this repository. When it is added, AskTito on the website uses the **same AI
engine** through a separate, unauthenticated scope. It must never be a second engine.

- **Endpoint:** for example `POST /v1/public/asktito/messages`, with no auth.
- **Its own controls:** a separate feature flag, its own rate limits (per IP and device) and its own daily cap, plus
  CSRF/origin checks.
- **What it covers:** product discovery, registration guidance, published fees and limits, merchant onboarding,
  business solutions, developer integration guidance, FAQs and support, with links to `https://app.titopay.co.za`.
- **Scope:** public functions only. No account cards, no wallet or customer data, and no authenticated actions.
  Buttons are links to the app or to public pages.
- **Admin:** the management section shows public and app usage separately, and has separate on/off switches and
  kill switches.

## Production readiness (keep AI off until every item passes)

1. Gemini connectivity verified from TitoPay's **own production server** (admin Test connection, not only telnet).
2. Currently supported Gemini models verified (model names change; keep the Flash-Lite backup).
3. Google's data-processing terms reviewed. A paid tier if any customer data could ever be processed.
4. Confirmed that no private customer information leaves TitoPay (inspect recorded outbound requests).
5. Financial-integrity and full regression tests pass (`npm test` here, plus the API suites).
6. The emergency kill switch is tested (app and public site separately).
7. Public and authenticated access are tested as strictly separated.
8. The owner has tested AskTito on an actual phone.

If any item fails, keep that AI feature disabled and report the blocker.

## Testing

`tests/assistant-ai.js` mocks the API and checks the following:

- AskTito branding, the welcome message, the placeholder, the security footer and the quick actions shown for each account type;
- Check Fees asks AskTito; Get Support creates nothing until the customer taps a choice, and exactly one ticket
  is created, with an idempotency key;
- closing AskTito cancels a pending answer;

- a plain reply renders exactly as before;
- AI replies show the notice, cards, buttons, account card and feedback;
- unknown and hidden actions are dropped, and `<script>` in replies is escaped;
- buttons open the right screens;
- the PIN/OTP/card guard sends nothing;
- the memory is restored, then cleared on logout;
- no transaction is ever posted.
