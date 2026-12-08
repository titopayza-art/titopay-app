// TitoPay Assistant: AI-ready reply fields, safety guard and session memory.
// Drives the real app against a mocked API (see AI-ASSISTANT-INTEGRATION.md).
const { launchOptions, BASE_URL, CATALOGUE } = require("./lib/env");
const { chromium, devices } = require("playwright");
const fs = require("fs");
const OUT = process.env.SHOT_DIR || "tests/artifacts";
const ACCOUNT = process.argv[2] || "personal";

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const cat = JSON.parse(fs.readFileSync(CATALOGUE, "utf8"));
  const browser = await chromium.launch({ ...launchOptions() });
  const ctx = await browser.newContext(devices["iPhone 13"]);
  await ctx.addInitScript(() => localStorage.setItem("titopay_candidate_auth_v1", JSON.stringify({ accessToken: "t", refreshToken: "r" })));

  const botPosts = [];
  const feedbackPosts = [];
  const escalationPosts = [];
  let txPosts = 0;
  await ctx.route("https://api.titopay.co.za/**", async (route) => {
    const u = new URL(route.request().url()); const m = route.request().method();
    const J = (b, st = 200) => route.fulfill({ status: st, contentType: "application/json", body: JSON.stringify(b) });
    if (m === "POST" && /\/v1\/(transactions|qr\/pay|wallets\/transfer)/.test(u.pathname)) txPosts += 1;
    if (u.pathname === "/v1/chatbot/messages") {
      const body = JSON.parse(route.request().postData() || "{}");
      botPosts.push(body);
      const q = String(body.message || "").toLowerCase();
      if (q.includes("plain")) return J({ answer: "Plain answer from the existing bot.", needsEscalation: false });
      if (q.includes("slow")) { await new Promise((r) => setTimeout(r, 2500)); return J({ answer: "Late answer that must not appear.", needsEscalation: false }).catch(() => {}); }
      if (q.includes("fees")) return J({ answer: "Published fees answer.", needsEscalation: false });
      return J({
        answer: "Open Send Money and choose a contact. <img src=x onerror=\"window.__xss=1\">",
        needsEscalation: false,
        ai: { enabled: true, notice: "Answers are written by AI (Google Gemini). Never share your PIN, OTP or password." },
        actions: ["send-money", "withdraw", "transfer-everything", "lock-wallet", "learn"],
        cards: [
          { title: "Send Money", description: "Send to a username, cellphone number or email.", meta: "No fee", action: "send-money" },
          { title: "<script>window.__xss=2</script>Learn", description: "Guides", action: "delete-account" }
        ],
        accountCard: { title: "Your wallet", rows: [{ label: "Available", value: "R 12 847.50" }] },
        feedbackToken: "fb-123"
      });
    }
    if (u.pathname === "/v1/chatbot/escalations") {
      escalationPosts.push(JSON.parse(route.request().postData() || "{}"));
      await new Promise((r) => setTimeout(r, 400));
      return J({ ticket: { id: "tk1", ticketRef: "TP-SUP-1001" }, conversation: { id: "c9", status: "WAITING_FOR_AGENT" } });
    }
    if (u.pathname === "/v1/chatbot/feedback") { feedbackPosts.push(JSON.parse(route.request().postData() || "{}")); return J({ ok: true }); }
    if (u.pathname.includes("/chat/")) return J({ items: [], messages: [] });
    let body = { ok: true, items: [] };
    if (u.pathname === "/health") body = { status: "ok" };
    else if (u.pathname === "/v1/maintenance/public") body = { maintenance: { pwa: { enabled: false } } };
    else if (u.pathname === "/v1/services") body = cat;
    else if (u.pathname === "/v1/auth/me") body = { user: { id: "u1", fullName: "Naledi Mokoena", businessName: "Naledi Trading", username: "naledi", accountType: ACCOUNT, status: "active", walletId: "81234567", ficaStatus: "approved", phone: "+27821234567" } };
    else if (u.pathname === "/v1/wallets") body = { items: [{ wallet_id: "81234567", available_balance: 12847.5 }] };
    J(body);
  });

  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + String(e).slice(0, 170)));
  page.on("console", (msg) => { if (msg.type() === "error" && !/Failed to load resource|frame-ancestors|WebSocket/.test(msg.text())) errs.push("console: " + msg.text().slice(0, 150)); });
  page.on("dialog", (d) => d.dismiss());
  await page.goto(`${BASE_URL}/index.html#services`, { waitUntil: "networkidle" }).catch(() => {});
  await page.waitForTimeout(3400);

  const failures = [];
  const check = (cond, label) => { if (!cond) failures.push(label); };
  const R = { account: ACCOUNT };
  const openBot = async () => {
    await page.evaluate(() => document.querySelector('[data-action="chatbot"]')?.click());
    await page.waitForSelector(".chatbot-panel", { timeout: 5000 });
    await page.waitForTimeout(300);
  };
  const send = async (text) => {
    await page.fill("#chatbot-message-input", text);
    await page.click('form[data-form="chatbot"] button[type="submit"]');
    await page.waitForTimeout(900);
  };
  const thread = () => page.evaluate(() => {
    const t = document.querySelector(".chat-thread");
    return {
      messages: [...t.querySelectorAll(".chat-message")].map((n) => ({ role: n.classList.contains("user") ? "user" : "assistant", text: n.textContent.trim() })),
      note: t.querySelector(".assistant-ai-note")?.textContent.trim() || "",
      actions: [...t.querySelectorAll(".assistant-actions [data-assistant-action]")].map((b) => b.dataset.assistantAction),
      actionLabels: [...t.querySelectorAll(".assistant-actions [data-assistant-action]")].map((b) => b.textContent.trim()),
      cards: [...t.querySelectorAll(".assistant-card")].map((c) => ({ text: c.textContent.trim(), action: c.dataset.assistantAction || "" })),
      account: t.querySelector(".assistant-account-card")?.textContent.replace(/\s+/g, " ").trim() || "",
      feedback: t.querySelectorAll(".assistant-feedback").length,
      scripts: t.querySelectorAll("script, img").length,
      reset: !!t.querySelector("[data-assistant-reset]")
    };
  });

  await openBot();

  // 0. AskTito identity, quick actions and security footer.
  R.brand = await page.evaluate(() => {
    const card = document.querySelector(".modal-card");
    return {
      title: card.querySelector(".modal-head h2")?.textContent.trim(),
      tagline: card.querySelector(".asktito-tagline")?.textContent.trim(),
      welcome: card.querySelector(".chat-thread .chat-message.assistant p")?.textContent.trim(),
      placeholder: card.querySelector("#chatbot-message-input")?.getAttribute("placeholder"),
      footer: card.querySelector(".asktito-security")?.textContent.trim(),
      quick: [...card.querySelectorAll(".asktito-quick")].map((b) => b.textContent.trim()),
      launcher: document.querySelector('[data-action="chatbot"]')?.getAttribute("aria-label"),
      oldNames: /TitoPay (Assistant|Chatbot|Concierge)/.test(card.innerText)
    };
  });
  check(R.brand.title === "AskTito", "header is AskTito");
  check(R.brand.tagline === "Smart Payments. Simplified.", "tagline");
  check(R.brand.welcome === "Hi there! Welcome to TitoPay. I’m AskTito, your digital payments assistant. How can I help you today?", "welcome message");
  check(R.brand.placeholder === "Ask Tito anything…", "input placeholder");
  check(R.brand.footer === "Never share your PIN, password or OTP.", "security footer");
  check(R.brand.launcher === "Open AskTito" && !R.brand.oldNames, "no old assistant names shown");
  ["Add Money", "Check Fees", "Buy Electricity", "Airtime & Data", "Payment Requests", "QR Payments", "TitoPay Business", "Get Support"].forEach((label) => check(R.brand.quick.includes(label), "quick action " + label));
  if (ACCOUNT === "personal") check(R.brand.quick.includes("Send Money") && R.brand.quick.includes("Withdraw Money"), "personal: Send and Withdraw quick actions");
  else check(!R.brand.quick.includes("Send Money") && !R.brand.quick.includes("Withdraw Money"), "business: personal-only quick actions hidden");
  await page.screenshot({ path: `${OUT}/asktito-${ACCOUNT}.png` });

  // 0b. Check Fees asks AskTito; Get Support asks before creating anything, and never twice.
  await page.click('[data-asktito-ask="What fees does TitoPay charge?"]');
  await page.waitForTimeout(900);
  check(botPosts.at(-1)?.message === "What fees does TitoPay charge?", "Check Fees asks AskTito");
  await page.click('.asktito-quick[data-assistant-action="customer-care"]');
  await page.waitForTimeout(300);
  check(escalationPosts.length === 0 && await page.$(".support-escalation"), "Get Support shows the choices, creates nothing yet");
  await page.evaluate(() => { const b = document.querySelector('[data-support-escalation="live_chat"]'); b.click(); b.click(); });
  await page.waitForTimeout(900);
  await page.evaluate(() => document.querySelector('[data-support-escalation="callback"]')?.click());
  await page.waitForTimeout(600);
  check(escalationPosts.length === 1 && escalationPosts[0].idempotencyKey && escalationPosts[0].idempotencyKey === escalationPosts[0].clientMessageId, "one support ticket only, with an idempotency key");
  R.escalation = { posts: escalationPosts.length, after: await page.evaluate(() => [...document.querySelectorAll(".chat-message.assistant p")].slice(-1)[0]?.textContent) };
  check(/already with TitoPay Customer Care\. Reference TP-SUP-1001/.test(R.escalation.after || ""), "second request shows the existing reference");
  await page.evaluate(() => { sessionStorage.removeItem("titopay_support_conversation_id"); sessionStorage.removeItem("titopay_support_conversation_status"); });

  // 0c. Closing AskTito cancels a pending answer.
  await page.evaluate(() => document.querySelector(".modal-card [data-close]")?.click());
  await page.waitForTimeout(300);
  await page.evaluate(() => sessionStorage.removeItem("titopay_assistant_transcript_v1"));
  await openBot();
  await page.fill("#chatbot-message-input", "slow question");
  await page.click('form[data-form="chatbot"] button[type="submit"]');
  await page.waitForTimeout(400);
  R.thinking = await page.evaluate(() => document.querySelector(".asktito-thinking")?.textContent.trim());
  check(R.thinking === "AskTito is thinking", "progress indicator while waiting");
  await page.evaluate(() => document.querySelector(".modal-card [data-close]")?.click());
  await page.waitForTimeout(2800);
  const memory = await page.evaluate(() => sessionStorage.getItem("titopay_assistant_transcript_v1") || "");
  check(!/Late answer|could not connect/.test(memory), "cancelled answer is not shown or saved");
  await page.evaluate(() => sessionStorage.removeItem("titopay_assistant_transcript_v1"));
  await openBot();

  // 1. A plain reply renders exactly as before.
  await send("plain question about fees");
  let t = await thread();
  check(t.messages.at(-1)?.text === "Plain answer from the existing bot.", "plain reply shown as before");
  check(!t.note && !t.actions.length && !t.cards.length && !t.feedback, "plain reply: no AI notice, buttons, cards or feedback");

  // 2. AI reply: notice, allow-listed buttons, cards, account card, feedback, escaping.
  await send("How do I send money?");
  t = await thread();
  R.aiReply = t;
  check(/Google Gemini/.test(t.note), "AI notice shown");
  check(!t.actions.includes("transfer-everything"), "unknown action dropped");
  check(t.actions.length <= 3, "at most three buttons");
  check(t.actions.includes("lock-wallet") || t.actions.length === 3, "lock-wallet allowed");
  if (ACCOUNT === "personal") check(t.actions[0] === "send-money" && t.actions.includes("withdraw"), "personal: Send Money and Withdraw offered");
  else check(!t.actions.includes("send-money") && !t.actions.includes("withdraw"), "business: personal-only services not offered");
  check(t.cards.length === 2 && t.cards[1].action === "", "card with an unknown action is shown but not tappable");
  check(t.cards.some((c) => c.text.includes("<script>")), "card title shown as plain text");
  check(t.scripts === 0 && !(await page.evaluate(() => window.__xss)), "no HTML or script executed from the reply");
  check(/Available\s*R 12 847.50/.test(t.account), "account card shown");
  check(t.feedback === 1, "feedback shown under the latest answer");
  await page.screenshot({ path: `${OUT}/assistant-ai-${ACCOUNT}.png` });

  // 3. Feedback posts the token.
  await page.click('[data-assistant-feedback="yes"]');
  await page.waitForTimeout(400);
  check(feedbackPosts.length === 1 && feedbackPosts[0].feedbackToken === "fb-123" && feedbackPosts[0].helpful === true, "feedback sent with its token");

  // 4. PIN / OTP / card guard: nothing is sent.
  const before = botPosts.length;
  await send("my OTP is 123456");
  await send("card 4111 1111 1111 1111 please check");
  await send("my password is Secret123");
  t = await thread();
  check(botPosts.length === before, "secrets never sent to the API");
  check(t.messages.some((m) => m.role === "user" && m.text === "my OTP is ••••••"), "OTP masked in the chat");
  check(!t.messages.some((m) => /123456|4111|Secret123/.test(m.text)), "no secret visible in the chat");
  check(t.actions.includes("lock-wallet"), "Lock my wallet offered after a secret");

  // 5. Session memory: close and reopen.
  const countBefore = t.messages.length;
  await page.evaluate(() => document.querySelector(".modal-card [data-close]")?.click());
  await page.waitForTimeout(400);
  await openBot();
  t = await thread();
  R.restoredMessages = t.messages.length;
  check(t.reset, "New conversation button after reopening");
  check(t.messages.some((m) => m.text === "Plain answer from the existing bot.") && t.messages.some((m) => m.text.startsWith("Open Send Money")), "conversation restored");
  check(!t.account && t.feedback === 0, "account card and feedback are not restored");
  check(t.messages.length >= countBefore - 6, "restored conversation is complete");

  // 6. A button opens the screen (never submits anything).
  if (ACCOUNT === "personal") {
    await page.click('.assistant-actions [data-assistant-action="send-money"]');
    await page.waitForTimeout(900);
    R.openedHeading = await page.evaluate(() => document.querySelector(".modal-card h2")?.textContent.trim());
    check(/send/i.test(R.openedHeading || ""), "Send Money button opens Send Money: " + R.openedHeading);
    await page.evaluate(() => document.querySelector(".modal-card [data-close]")?.click());
    await page.waitForTimeout(400);
    await openBot();
  }

  // 7. New conversation clears the memory.
  await page.click("[data-assistant-reset]");
  await page.waitForTimeout(400);
  t = await thread();
  check(t.messages.length === 1 && !t.reset, "New conversation starts fresh");
  await send("How do I send money?");

  // 8. Logout clears the memory.
  await page.evaluate(() => document.querySelector(".modal-card [data-close]")?.click());
  await page.waitForTimeout(300);
  await page.evaluate(() => { location.hash = "profile"; });
  await page.waitForTimeout(900);
  const hadMemory = await page.evaluate(() => !!sessionStorage.getItem("titopay_assistant_transcript_v1"));
  await page.evaluate(() => document.querySelector('[data-action="logout"]')?.click());
  await page.waitForTimeout(900);
  const afterLogout = await page.evaluate(() => sessionStorage.getItem("titopay_assistant_transcript_v1"));
  check(hadMemory && !afterLogout, "logout clears the conversation memory");

  check(txPosts === 0, "no transaction posted");
  await browser.close();
  console.log(JSON.stringify({ account: ACCOUNT, failures, errors: errs, txPosts, botPosts: botPosts.length, escalations: escalationPosts.length, details: R }, null, 2));
})();
