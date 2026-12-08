# TitoPay Assistant: Gemini AI integration (app side ready, v194)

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

## Testing

`tests/assistant-ai.js` mocks the API and checks the following:

- a plain reply renders exactly as before;
- AI replies show the notice, cards, buttons, account card and feedback;
- unknown and hidden actions are dropped, and `<script>` in replies is escaped;
- buttons open the right screens;
- the PIN/OTP/card guard sends nothing;
- the memory is restored, then cleared on logout;
- no transaction is ever posted.
