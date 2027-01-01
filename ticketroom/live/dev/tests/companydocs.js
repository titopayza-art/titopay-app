// Company documents (Admin, Company documents; assets/company-docs.js) and the company line
// (Site settings, Legal details), CD1-CD4:
//   CD1 only admins can open the documents; the numbers are real events only (test events
//       left out); the wording saves and checks the email; the company line saves, reaches
//       the public site settings and can be cleared again
//   CD2 the page: four documents that fit their paper, the company line on the documents and in
//       the website footer, fee amounts only when "Show our fee amounts" is ticked, a proposal
//       for each audience addressed to the organisation typed in, saved wording kept on reload
//   CD3 printing: the profile is two A4 pages, the deck one 16:9 page per slide
//   CD4 on a phone the page has no sideways scroll and the document tabs are easy to press
//   CD5 organiser portal, How TicketRoom works: members only, only the wording that guide
//       prints, the same guide read only (no wording form), two A4 pages, fine on a phone
//
//   node tests/companydocs.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const q = (s, p = []) => sql(DATA, s, p);
const LINE = "A TitoPay Company";
// Page count and size of the first page of a PDF made by Chrome.
function pdfInfo(buf) {
  const t = buf.toString("latin1");
  const box = (t.match(/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/) || []).slice(1).map(Number);
  return { pages: (t.match(/\/Type\s*\/Page(?![a-z])/g) || []).length, w: Math.round(box[0] || 0), h: Math.round(box[1] || 0) };
}

async function main() {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const settings = (await admin.call("GET", "/api/admin/settings")).settings;
  const legalBefore = settings.legal, docsBefore = settings.documents;

  try {
    await test("CD1 admins only, real numbers, wording and company line save", async () => {
      let st = 0; try { await new Client(BASE, DATA).call("GET", "/api/admin/documents"); } catch (e) { st = Number((e.message.match(/-> (\d+)/) || [])[1]); }
      assert(st === 401 || st === 403, "signed out got " + st);
      const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
      st = 0; try { await cust.call("GET", "/api/admin/documents"); } catch (e) { st = Number((e.message.match(/-> (\d+)/) || [])[1]); }
      assert(st === 401 || st === 403, "customer got " + st);

      const d = await admin.call("GET", "/api/admin/documents");
      const live = q("SELECT COUNT(*) AS n FROM events WHERE is_test = 0 AND status IN ('published','completed')")[0].n;
      const all = q("SELECT COUNT(*) AS n FROM events WHERE status IN ('published','completed')")[0].n;
      assert(d.numbers.events === Number(live), `events ${d.numbers.events}, expected ${live} (all ${all})`);
      assert(d.company.name === "TicketRoom" && d.company.entityName, "company " + JSON.stringify(d.company));
      assert(d.benefits.length >= 8 && d.benefits.every((b) => b.title && b.text), "benefits");
      assert(d.fees.online === 1000 && d.fees.boxOffice === 2500, "fees " + JSON.stringify(d.fees));
      assert(d.documents.showFees === false && d.documents.about.length > 40, "defaults " + JSON.stringify(d.documents));

      let bad = ""; try { await admin.call("PUT", "/api/admin/settings/documents", { ...d.documents, contactEmail: "not-an-email" }); } catch (e) { bad = e.message; }
      assert(/-> 422/.test(bad), "bad email accepted: " + bad);
      const saved = (await admin.call("PUT", "/api/admin/settings/documents", { ...d.documents, contactName: "Test Person", contactEmail: "partners@example.com" })).value;
      assert(saved.contactName === "Test Person" && saved.contactEmail === "partners@example.com", "saved " + JSON.stringify(saved));

      await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: LINE });
      const pub = await new Client(BASE, DATA).call("GET", "/api/site");
      assert(pub.legal.companyLine === LINE, "public companyLine " + pub.legal.companyLine);
      assert(!("documents" in pub), "documents wording is public");
      const { companyLine, ...noLine } = { ...legalBefore };
      await admin.call("PUT", "/api/admin/settings/legal", noLine);
      assert(((await new Client(BASE, DATA).call("GET", "/api/site")).legal.companyLine || "") === "", "company line not cleared");
      let long = ""; try { await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: "x".repeat(61) }); } catch (e) { long = e.message; }
      assert(/-> 422/.test(long), "61 characters accepted");
      await admin.call("PUT", "/api/admin/settings/documents", docsBefore);
    });

    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
    const browser = await chromium.launch({ executablePath: CHROME });
    async function open(url, opts = {}, who = admin) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, ...opts });
      await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
      await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
      await page.goto(BASE + url);
      return page;
    }
    const docText = (p) => p.$eval("[data-paper]", (e) => e.textContent);
    const fits = (p) => p.$eval("[data-fit]", (e) => e.hidden);
    try {
      await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: LINE });
      let P;
      await test("CD2 the documents fit, carry the company line, hide fees until asked, address each audience", async () => {
        P = await open("/admin#/");
        await P.waitForSelector('#sidenav a[href="#/documents"]', { timeout: 20000 });
        await P.click('#sidenav a[href="#/documents"]');
        await P.waitForSelector("[data-sheet]", { timeout: 20000 });
        assert(await P.$$eval("[data-sheet]", (x) => x.length) === 2, "profile pages");
        assert(await fits(P), "profile does not fit");
        assert((await docText(P)).toUpperCase().includes(LINE.toUpperCase()), "no company line on the profile");

        await P.click('.cd-tabs a[href="#/documents/deck"]');
        await P.waitForSelector(".dk-slide", { timeout: 10000 });
        const slides = await P.$$eval(".dk-slide", (x) => x.length);
        assert(slides >= 7, "slides " + slides);
        assert(await fits(P), "deck does not fit");
        assert(!/R10\b|R25\b/.test(await docText(P)), "fee amounts shown without the box ticked");
        await P.check('[data-words] input[name="showFees"]');
        const withFees = await docText(P);
        assert(/R10\b/.test(withFees) && /R25\b/.test(withFees), "fee amounts missing when ticked");
        await P.uncheck('[data-words] input[name="showFees"]');

        await P.click('.cd-tabs a[href="#/documents/proposal"]');
        await P.waitForSelector("#cd-au", { timeout: 10000 });
        await P.fill("#cd-org", "Umoja Capital");
        for (const [aud, title] of [["partner", "Partnership proposal"], ["funder", "Funding proposal"], ["sponsor", "Sponsorship proposal"], ["venue", "A proposal for your venue"]]) {
          await P.selectOption("#cd-au", aud);
          const t = await docText(P);
          assert(t.includes(title), `${aud}: no title`);
          assert(t.includes("Umoja Capital"), `${aud}: organisation missing`);
          assert(t.includes(`TicketRoom (${LINE})`), `${aud}: no company line in the signature`);
          assert(await fits(P), `${aud}: does not fit`);
        }

        await P.click('.cd-tabs a[href="#/documents/how"]');
        await P.waitForFunction(() => document.querySelector("[data-paper]")?.textContent.includes("For organisers"), null, { timeout: 10000 });
        assert(await fits(P), "guide does not fit");

        // Saved wording stays after a reload.
        await P.fill("#cd-cn", "Lerato Dlamini");
        await P.click("[data-save]");
        await P.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => /Wording saved/.test(t.textContent)), null, { timeout: 10000 });
        await P.reload();
        await P.waitForSelector("#cd-cn", { timeout: 20000 });
        assert(await P.inputValue("#cd-cn") === "Lerato Dlamini", "wording not kept");
        assert((await docText(P)).includes("Lerato Dlamini"), "contact not on the guide");
        assert(!P.errors.length, "page errors: " + P.errors.join(" | "));

        // The website footer: the legal name, then the company line.
        const H = await open("/");
        await H.waitForSelector("[data-legal-identity]", { timeout: 20000 });
        await H.waitForFunction((l) => document.querySelector("[data-legal-identity]").textContent.includes(l), LINE, { timeout: 10000 });
        const foot = await H.$eval("[data-legal-identity]", (e) => e.textContent);
        assert(foot.indexOf(legalBefore.entityName) >= 0 && foot.indexOf(legalBefore.entityName) < foot.indexOf(LINE), "footer " + foot);
        await H.context().close();
      });

      await test("CD3 printing: profile two A4 pages, deck one 16:9 page per slide", async () => {
        await P.goto(BASE + "/admin#/documents/profile");
        await P.waitForSelector("[data-sheet]", { timeout: 20000 });
        await P.emulateMedia({ media: "print" });
        const a4 = pdfInfo(await P.pdf({ preferCSSPageSize: true, printBackground: true }));
        assert(a4.pages === 2 && a4.w === 595 && a4.h === 842, "profile " + JSON.stringify(a4));
        await P.emulateMedia({ media: "screen" });
        await P.goto(BASE + "/admin#/documents/deck");
        await P.waitForSelector(".dk-slide", { timeout: 20000 });
        const slides = await P.$$eval(".dk-slide", (x) => x.length);
        await P.emulateMedia({ media: "print" });
        const deck = pdfInfo(await P.pdf({ preferCSSPageSize: true, printBackground: true }));
        assert(deck.pages === slides && deck.w === 960 && deck.h === 540, `deck ${JSON.stringify(deck)}, slides ${slides}`);
        await P.context().close();
      });

      await test("CD4 phone: no sideways scroll, tabs easy to press", async () => {
        const M = await open("/admin#/documents/proposal", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        await M.waitForSelector("[data-sheet]", { timeout: 20000 });
        const wide = await M.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, "sideways scroll " + wide);
        const h = await M.$$eval(".cd-tabs a", (x) => Math.min(...x.map((a) => a.getBoundingClientRect().height)));
        assert(h >= 40, "tab height " + h);
        assert(!M.errors.length, "page errors: " + M.errors.join(" | "));
        await M.context().close();
      });

      await test("CD5 organiser portal: How TicketRoom works, members only, read only, prints on two A4 pages", async () => {
        const url = `/api/organiser/${SEED.organiser.orgId}/how-it-works`;
        const status = async (c) => { try { await c.call("GET", url); return 200; } catch (e) { return Number((e.message.match(/-> (\d+)/) || [])[1]); } };
        const out = await status(new Client(BASE, DATA));
        assert(out === 401 || out === 403, "signed out got " + out);
        const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
        const st = await status(cust);
        assert(st === 403 || st === 404, "a customer who is not in the organisation got " + st);
        await admin.call("PUT", "/api/admin/settings/documents", { ...docsBefore, contactName: "Lerato Dlamini", team: "Secret Person, Founder", askAmount: "R9 million", askUse: "Hidden use" });
        const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
        const h = await org.call("GET", url);
        assert(Object.keys(h.documents).sort().join() === "about,contactEmail,contactName,contactPhone,contactRole,showFees", "wording sent " + Object.keys(h.documents));
        assert(!("numbers" in h) && !("benefits" in h) && !("audiences" in h), "more than the guide needs: " + Object.keys(h));
        assert(!JSON.stringify(h).includes("Secret Person") && !JSON.stringify(h).includes("R9 million"), "team or funding ask sent to an organiser");
        assert(h.company.companyLine === LINE && h.fees.online === 1000, "company or fees " + JSON.stringify(h.company));

        const O = await open("/organisers#/", {}, org);
        await O.waitForSelector('#sidenav a[href="#/how"]', { timeout: 20000 });
        await O.click('#sidenav a[href="#/how"]');
        await O.waitForSelector("[data-sheet]", { timeout: 20000 });
        assert(await O.$$eval("[data-sheet]", (x) => x.length) === 2, "guide pages");
        const t = await docText(O);
        assert(t.includes("How TicketRoom works") && t.includes("For ticket buyers") && t.includes("For organisers") && t.includes("Lerato Dlamini"), "guide text");
        assert(t.toUpperCase().includes(LINE.toUpperCase()), "no company line");
        assert(!/R10\b|R25\b/.test(t), "fee amounts shown without the box ticked");
        assert(await O.$$eval("[data-words], .cd-tabs, [data-fit], [data-save]", (x) => x.length) === 0, "admin wording form or tabs on the organiser page");
        assert(await O.$eval(".page-head h1", (e) => e.textContent.trim()) === "How TicketRoom works", "page title");
        const over = await O.$$eval("[data-sheet]", (xs) => xs.filter((el) => el.scrollHeight > el.clientHeight + 2 || [...el.querySelectorAll(".cd-body")].some((b) => b.scrollHeight > b.clientHeight + 2)).length);
        assert(over === 0, "the guide does not fit its pages");
        await O.emulateMedia({ media: "print" });
        const a4 = pdfInfo(await O.pdf({ preferCSSPageSize: true, printBackground: true }));
        assert(a4.pages === 2 && a4.w === 595 && a4.h === 842, "printed " + JSON.stringify(a4));
        await O.emulateMedia({ media: "screen" });
        if (process.env.TR_SHOTS) await O.screenshot({ path: path.join(process.env.TR_SHOTS, "organiser-how.png"), fullPage: true });
        assert(!O.errors.length, "page errors: " + O.errors.join(" | "));
        await O.context().close();

        const M = await open("/organisers#/how", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" }, org);
        await M.waitForSelector("[data-sheet]", { timeout: 20000 });
        const wide = await M.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, "sideways scroll on a phone " + wide);
        if (process.env.TR_SHOTS) await M.screenshot({ path: path.join(process.env.TR_SHOTS, "organiser-how-phone.png"), fullPage: true });
        assert(!M.errors.length, "phone page errors: " + M.errors.join(" | "));
        await M.context().close();
        await admin.call("PUT", "/api/admin/settings/documents", docsBefore);
      });
    } finally { await browser.close(); }
  } finally {
    await admin.call("PUT", "/api/admin/settings/legal", legalBefore).catch(() => {});
    await admin.call("PUT", "/api/admin/settings/documents", docsBefore).catch(() => {});
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
