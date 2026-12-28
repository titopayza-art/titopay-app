SA MUSEUM: samuseum.co.za
=========================

PUT IT ONLINE (cPanel, PHP 8.0 or newer with curl, mbstring and iconv; no database)
1. In cPanel, open File Manager and go to public_html (or the folder samuseum.co.za points to).
2. Upload the zip and choose Extract. index.php must sit directly in that folder.
   Turn on "Show hidden files" and check that .htaccess is there too.
3. Turn on SSL for the domain. The site sends every visitor to https.
4. Open config.php and fill in:
     email             where visitors report mistakes
     editor_name, editor_email, studio_password
                       your own sign-in for samuseum.co.za/studio (password of 10 or more characters)
     payfast           merchant ID, merchant key and passphrase
     bank              optional, for direct transfers
5. The folders "data" and "uploads" must be writable (755 is normal on cPanel).
6. Security check: samuseum.co.za/config.php and samuseum.co.za/content/events.txt must both be refused.
   This file (README.txt) is refused too, so read it from your own copy.

DONATIONS
The Donate page says "not open yet" until Payfast or bank details are filled in.
- Set 'sandbox' => true with your Payfast sandbox details and make a test payment first.
- Then switch to false with your live details and make one small real donation.
- Monthly giving appears only when a passphrase is set. It must be the same in Payfast,
  and recurring billing must be enabled on your Payfast account.
- Confirmed donations are totalled in Studio. Names and emails stay in Payfast.
- Do not promise tax certificates unless SARS has approved you under Section 18A.

VOLUNTEER CONTRIBUTORS
1. People apply at samuseum.co.za/contribute.
2. You approve or decline them in Studio > Contributors. They get the answer by email.
3. They write exhibits, articles or day entries and send them for review.
4. You run the Copilot safety check, read the piece, open its sources, then publish it, send it back
   with a note, or decline it. Their name appears on the piece and on the Contributors page.
You can make a trusted contributor an editor. Editors review work and approve people. Only you can
appoint editors, create password reset links and see donations.
Email is sent by your web host. If messages do not arrive, create no-reply@samuseum.co.za in cPanel and
check Email Deliverability there. "Reset link" in Studio works without email.

WHAT GOES WHERE
- Exhibits: the main story, shown in the order it happened.
- Articles: profiles are grouped by period, oldest first. Other articles come before them, newest first.
  Each is a Profile, Explainer, Heritage news or Opinion.
  Opinion pieces carry a notice that the view is the writer's, not the museum's.
- Today in History: one or two sentences for a day of the year. Every day has at least one entry.
You can correct any exhibit or article that came with the site from Studio > Published.
In a text, [words](/exhibit/sharpeville) makes a link to another page of the museum.
The 50 profiles and the day entries were written with AI from public sources. Read them against their
sources before you rely on them, and put a name under "Checked by" when someone has.

NO PROPAGANDA
The rule is on the About page and applies to every writer: judge every side by the same standard, say who
found what, include the facts that do not suit you, and do not call people heroes or villains. The Copilot
check marks a piece "Needs care" if it reads as propaganda. Copilot has blind spots too, so ask two people
who disagree about politics to read anything sensitive.

THE COPILOT SAFETY CHECK
Nothing can be published without one. If the text changes afterwards, it must be checked again.
"Unsafe" always blocks publishing. "Needs care" needs your confirmation. Copilot never publishes anything.
- By hand (works straight away, no cost): Studio gives you the text to copy into Copilot; paste the answer back.
- Automatic (optional): Microsoft offers this for websites through Azure OpenAI, which is billed per use.
  Create a resource and deploy a chat model at portal.azure.com, then fill in "copilot" in config.php.
  The check then runs as soon as a piece is sent for review.
Copilot reads text only. Look at photographs yourself. It also makes mistakes, so always read the piece.

WRITING WITH COPILOT
Studio > My work > Draft with Copilot gives you a prompt to copy and a box for the answer. The result is a
private draft. AI tools invent dates, quotes and links, so open every source before you send it on.

UPDATING LATER
Never overwrite config.php, data or uploads. Those hold your settings, accounts, submissions and donation records.
Back up those three regularly.
