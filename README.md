# survey-tool

UniteGPS survey tool: build surveys in the admin side, send each person a private link, and collect answers in a Google Sheet.

- **Survey page:** `https://survey.cs.unitegps.com/?d=<token>` (what recipients open)
- **Admin side:** `https://survey.cs.unitegps.com/#/admin` (Google sign-in with an allowed unitegps.com account, or the admin key while `ALLOW_ADMIN_KEY` is TRUE)

## How it fits together

| Part | Where | What it does |
| --- | --- | --- |
| Page + admin (React) | `app/` → cs-server | Survey page and builder. `server/` hands it out. Put on the server with `bash scripts/deploy.sh`. |
| Forwarding page | `old-address/` → GitHub Pages | Keeps links to the old address, `https://zach04102.github.io/survey-tool/`, working. Published by `.github/workflows/pages.yml` on every push to `main`. |
| Backend (Apps Script) | `backend/Code.gs` → pasted into the Sheet's Apps Script | Stores surveys, recipients and responses in the Sheet; sends emails. |
| Data | Google Sheet "yellow. Transition Sign-ups" | **Surveys** tab (one row per survey, with its definition), **Settings**, and a Recipients + Responses tab per survey. |

Surveys are plain data (see `app/src/survey/types.ts`), so the builder edits them and the Sheet stores them. `app/src/survey/core.js` holds the rules, validation and text templates; the page imports it and `scripts/build-gs.mjs` copies it into `Code.gs`, so both sides behave the same.

## Writing surveys with Claude

Ask Claude for a survey and paste its JSON block into **New survey > Start from: A survey I paste in**. It's checked, saved as a Draft and opened in the builder. The instructions Claude follows are in `docs/survey-writer-skill.md` (also available as the *survey-writer* skill); `docs/example-pasted-survey.md` is a sample.

## Changing things

- **A survey's questions, text or emails:** use the admin side. No code changes.
- **The page or admin side:** edit `app/`, commit, then run `bash scripts/deploy.sh` in WSL. **Pushing to `main` doesn't change the live page any more.** See [On the server](#on-the-server).
- **The backend:** edit `backend/Code.src.gs` (or `core.js`), then `node scripts/build-gs.mjs` and `node --test backend/test/backend.test.mjs`. Paste `backend/Code.gs` into the Apps Script editor, save, then **Deploy > Manage deployments > pencil > Version: New version > Deploy** (keeps the same /exec URL; access must stay *Anyone*). Then run `exportScriptSource` so the Drive copy matches.

## Local development

```
cd app && npm install && npm run dev       # page at http://localhost:5173/
node scripts/build-gs.mjs && node --test backend/test/backend.test.mjs
(cd app && npm ci) && node --test backend/test/import.test.mjs   # pasted surveys; needs the app's packages
node --test server/test/site.test.mjs      # the small web server
node backend/test/server.mjs 8790          # real Code.gs on an in-memory sheet, for browser tests. It serves app/dist
                                           # in a folder, so build with: cd app && BASE=/survey-tool/ npm run build
```

The app needs Node 20.19+ or 22.12+ to build (`cd app && npm ci && npx tsc -b && npm run build`); the backend tests run on Node 18 too.

## On the server

The survey page and admin side run on `cs-server` at `https://survey.cs.unitegps.com`, in a container called `survey-tool`. The `cs-server` repo has the server's own runbook. Answers, emails and the Sheet still go through the Apps Script backend, so there are no keys on the server. Run these in WSL, in `~/survey-tool`:

| Job | Command |
| --- | --- |
| Deploy the current commit | `bash scripts/deploy.sh` |
| Undo the last deploy | `bash scripts/rollback.sh` |
| See its log | `ssh cs-server 'docker logs --tail 100 survey-tool'` |
| See which version is live | `curl https://survey.cs.unitegps.com/healthz` |

- A deploy refuses if there is uncommitted work, and goes back to the previous version by itself if the new one isn't healthy.
- The server keeps no record of who opens which link. Don't turn on request logs for this address in Caddy: a survey link is private.
- **The web address** is also in the Sheet's **Settings** tab (`PAGE_URL`, `ADMIN_URL`), in the Link columns, and in the Google client's authorized origins. `old-address/index.html` forwards to it.

## Google sign-in for the admin side

The admin side accepts Google sign-in from `ADMIN_DOMAIN` accounts listed in `ADMIN_EMAILS` (Settings tab).

1. In Google Cloud, set the OAuth consent screen to **Internal** and create an OAuth client ID of type **Web application**
   with authorized JavaScript origins `https://survey.cs.unitegps.com` and `http://localhost:5173`. No redirect URI or client secret is needed.
2. Run **Survey tool > Set up** (setupSurveyTool) once to add the new Settings rows, then paste the client ID into `GOOGLE_CLIENT_ID`.
3. Sign in on the admin page. Once that works, set `ALLOW_ADMIN_KEY` to FALSE.

The backend checks each Google ID token with Google (audience, issuer, expiry, verified email, hosted domain, allowlist).
Sign-ins last about an hour; after that the page asks you to sign in again.

## Responses page and hover cards

The Responses page shows each answer as a card (newest first, no side-scrolling). Recipients shows the same summary when you hover over a district's status. **All answers in the Sheet** has every question.

What the cards show comes from `responseView` in the survey definition: a list of question ids, or `{ "label": "Migration", "fields": ["month", "weeks"] }` to join several into one line. Without it, every question shows. Choice tiles can have a short name for these screens (the "Short name" box under each choice in the editor). Both lists can show 10, 25, 50 or all rows; the choice is remembered in the browser.

## Rating questions (1 to 5)

A **Rating (1 to 5)** question shows five buttons in a row. In the builder you can set the words under the 1 and the 5, and which scores count as low (3 or lower unless you change it). Adding one also adds an optional "What's the main reason for your score?" question right after it, which you can edit or delete.

- The answer reads "4 out of 5" in the summary, emails and placeholders like `{score}`.
- In the Sheet it is the number 4, so formulas like `AVERAGE` work on the column.
- The Responses page shows a line per rating question above the cards, like "Score: 4.2 average · 18 scores · 3 low". Click the low count to show only those responses. The average always covers every response. On the cards and the Recipients hover card a rating is a chip, in the warning color when it is low.
- A rating hidden by a show-if rule is never saved and never counts as low.

## Customer owners

Each customer can have an **owner**: the teammate responsible for it. Two tabs in the Sheet hold this, shared by every survey. **Survey tool > Set up / update tabs** creates them.

| Tab | Columns | Who fills it in |
| --- | --- | --- |
| **Owners** | Name, Email, Booking link, and optionally Title | You, by hand in the Sheet. One row per teammate. |
| **Customers** | Customer, Owner, On hold, Hold reason, Held by, Held at | The app. Hand edits are obeyed too. |

- A customer is matched to a Recipients row by its organization name, ignoring capitals and extra spaces. So an owner applies in every survey that lists that customer.
- An owner can be used only if their name is in Owners with a valid `ADMIN_DOMAIN` email. A booking link counts only if it starts with `https://`. The Recipients screen says what's missing ("Not in the Owners tab", "No booking link").
- **On the Recipients screen:** each row has an Owner dropdown. Changing it changes every row of that customer on the list, and it saves with the list. "Paste from a spreadsheet" has an "Owner for these rows" picker. You can filter by owner, and Copy list ends with an Owner column. A row with no organization can't have an owner.
- Renaming a customer in a saved row copies its owner (and its hold) to the new name when the new name has none.
- **In emails:** `{owner}` is the owner's name and `{booking_link}` their booking page. They work in invites, reminders, FYIs, confirmation emails, the finish screen, and the address of link buttons and the finish-screen button (a button whose address comes out empty is hidden). An invite, reminder or FYI that uses one skips a row that can't fill it in, with the reason "No owner yet" or "No booking link for …". The survey page only ever gets the owner's name and booking link, never their email, and only when the survey uses one of them.
- **Replies:** the send window has "Send replies to each customer's owner", ticked when anyone on the list has an owner. Everyone else's replies go to the address you type. The From address and name don't change. The test email uses the sample row's owner so you can check it. When replies go to owners, or the email uses `{owner}` or `{booking_link}`, changing the Owners tab needs a new test.
- **Low-score alert:** when a submitted rating is low, the owner gets an email with every answer and a link to the Sheet (no reply-to, so nobody replies to the customer by accident). With no usable owner it goes to the address set under Edit survey > Emails > Low-score alert, then to the "To your team" address. One alert per submission; answering again with the same score sends no second alert.
- Owners only get emails and look at the Sheet. They don't need to sign in to the admin side.
- If the two tabs don't exist yet, everything works as if nobody had an owner or a hold.

## Customers on hold

Some customers shouldn't get check-ins for a while. Put them **on hold**. A hold is stored once per customer, in the Customers tab.

**A hold only affects surveys with "Skip customers on hold" turned on** (Edit survey > Emails, above the invite). That setting is meant for check-ins and is off unless you turn it on. Every other survey ignores holds, so **the yellow. sign-up still goes to held districts**: its invites, reminders, FYIs, links and Sheet tab are exactly as before.

- **Putting someone on hold:** on the Recipients screen of a survey that follows the hold list, open a row's menu > **Put on hold**. You can type a short reason; everyone who can open the Sheet can see it. **Take off hold** undoes it. It applies at once (no Save needed) and records who did it and when. It's disabled while the list has unsaved changes, and for a row with no organization.
- **What a hold does, in a survey that follows the hold list:**
  - Invites, reminders and FYIs skip that customer, with the reason "On hold". If a hold is added while someone has the send window open, the send is refused ("the list changed") and nothing goes out.
  - "Copy all links" leaves the row out and says how many were left out. The row's Copy link button reads "On hold". "Open their link" (a preview) still works.
  - The row shows an "On hold" chip, with the reason, who and when in its hover card, and there's an "on hold" filter.
  - In the Sheet, the customer's **Link** cell on that survey's Recipients tab reads `ON HOLD - do not send` instead of the link, so nobody (and no AI assistant reading the tab) sends it by hand. Taking the hold off puts the same link back. Links never change.
- **What a hold doesn't do:** it doesn't close the survey. A customer who already has their link can still open it and answer, and their answers, emails and low-score alert work as normal. It doesn't touch any survey that has "Skip customers on hold" off. If such a survey's send list includes held customers, the send window says so ("2 customers here are on hold. This survey doesn't follow the hold list, so they'll get this email."), and sends anyway.
- **Change holds in the app.** A hold typed straight into the Customers tab (any text under On hold except blank, `no` or `false`) does stop the app's sending right away, but the Link cells catch up only at the next list save or **Survey tool > Set up / update tabs**. If a customer is listed twice in the tab, one hold is enough.
- Each Recipients tab also gets copies for reading only: **Owner (from Customers tab)** in every survey, and **On hold (from Customers tab)** in surveys that follow the hold list. The app rewrites them; typing in them changes nothing. They appear once the Customers tab has at least one customer.
- Turning "Skip customers on hold" off again puts back any Link cell that says ON HOLD and empties that survey's On hold column.
- Pasted surveys keep `"followHolds": true`. A ready-to-paste check-in is in [docs/example-check-in-survey.md](docs/example-check-in-survey.md).

Not built yet: keeping several answers per customer, and results by district. For a second round of check-ins, make a copy of the survey (**New survey > Start from**) and add the people again. The copy keeps its "Skip customers on hold" setting, and owners and holds carry over by name.

## Link-open tracking (Invited → Opened → Started → Submitted)

Recipients shows where each person stands after the invite. It works for every survey and needs no extra Google permissions: the survey page tells the backend, and the backend writes four columns on that survey's Recipients tab.

| Column | Set when |
| --- | --- |
| **First opened at** | The link's page loads for the first time. |
| **Last opened at** | Each visit starts. |
| **Visits** | +1 per visit. Opening the link again within 30 minutes of the last visit is the same visit. |
| **Started at** | The person changes their first answer (once per link per browser; saved answers or a draft loading don't count). |

- Nothing is recorded for a survey that isn't Open, an invalid link, or a preview. IP address, browser and device are never recorded.
- **Previews (our own clicks don't count):** test emails and **Open their link** add `&preview=1` to the link. The page shows a small banner and nothing is tracked; submitting through a preview still saves to that person's record. **Copy link**, **Copy all links**, real invites and reminders never carry it.
- **On the Recipients screen:** each row has a stage chip (Not invited, Invited, Opened, Started, Answered; the furthest stage wins). The line above the table ("116 invited · 80 opened · 41 started · 30 submitted") filters the table when you click a number; click again to clear. Later stages count toward earlier ones, except Invited, which needs a real invite. **Invited, not opened** is its own filter. The ⋯ menu's **Copy list** copies the people showing (filter and search, every page) as tab-separated rows: organization, name, email, stage, last opened. No links.
- **Reading it:** Opened isn't proof a person read it, since email security tools can open links. Started and Submitted are the reliable signals. Not opened doesn't mean not received. A forwarded link counts on the original person's row.
- **Existing lists:** run **Survey tool > Set up / update tabs** once so every Recipients tab gets the columns (saving a list on the Recipients screen adds them too). Until a tab has them, opens on it are simply not recorded.
- The columns are found by their header text, so you can move them; your own columns are never overwritten.

## Sending invites and reminders

Recipients > **Send invites** / **Send reminders** email each person their own link from Gmail, through the Apps Script backend.

Safety checks, all enforced by the backend:
- `SENDING_ENABLED` in Settings must be TRUE (it starts FALSE). Turn it back off when you're done.
- Only an admin signed in with Google can send; the admin key can't.
- The survey must be Open, and the email must contain `{link}`.
- Before every send, the sender must email themselves a test of that exact email and sender (good for 24 hours). The test uses a real person's link marked as a preview, so clicking it isn't counted as them opening it.
- The sender types the number of people; the backend refuses if that or the list differs from what it would send now.
- Each person gets one invite, ever, and a reminder at most every 3 days; people who answered are skipped.
- One send is capped at `MAX_PER_SEND` (default 50). Sends are never retried automatically.
- Every email is logged in the **Send log** tab.

### Designed emails

By default invites and reminders are plain text. **Edit survey > Emails > Email design** can switch a survey to the **UniteGPS design**: logo, score buttons, a booking button and a sign-off. You still write plain text, and every email also carries the plain-text copy. FYIs, confirmation emails, "To your team" emails and low-score alerts stay plain text.

- `{link}` on a line of its own becomes the five score buttons, using the first rating question with no show-if rule on it or its section. Without one, it becomes a single button ("Open the survey" unless you change it). `{booking_link}` on a line of its own becomes the booking button ("Book a call" unless you change it). Inside a sentence, or used a second time, either one is a text link.
- `{owner}` or `{sender}` alone on the last line becomes the sign-off. To show a job title under an owner's name, type `Title` in the first empty cell of row 1 of the **Owners** tab and a title for each person, like Customer Success. Without it the sign-off says UniteGPS. Set up doesn't add this column.
- **Score links:** a score button opens the person's own link with `&score=4` added. The page fills that score in and asks them to press Send. **A click alone never saves an answer** and doesn't count as Started, so email security tools that open links can't answer for anyone.
- Changing the design, a button label, the rating's wording, the Submit button's label or anyone's Title needs a new test email.
- The setting is `emails.design: { "style": "unitegps", "linkLabel", "bookingLabel" }` in the survey definition; missing means plain text. Pasted and copied surveys keep it.
- The logo is `app/public/brand/unitegps-email.png`, loaded from `PAGE_URL`. Emails already sent load it from the address they were sent with, so keep `brand/` in the forwarding page too.
- Designed or not, a greeting like "Hi {name}," reads "Hi there," when the person has no name.

### CCs (FYI emails)

A recipient row can have CCs: other people at the organization who should know it's coming but shouldn't get the link. Put them in the **CC** column as `Name <email>; Name <email>` (or paste them as a fourth column).

- When a row's invite goes out, each CC gets their own **FYI email** right after it (Edit survey > Emails > FYI email to CCs). It can't contain `{link}`. `{cc_name}` is the CC's first name; `{name}` is the main contact.
- In the invite, `{cc_line}` becomes "I've also let Laura and Neil know this is coming." and disappears for rows with no CCs. `{cc_names}` is just the names.
- CCs are only emailed if that row's invite actually went out. The test email includes a test FYI, and changing the FYI needs a new test.
- `MAX_PER_SEND` counts the FYIs.
- **Send missing FYIs** shows up when an invited row's FYIs didn't all go out (a failure, or CCs added later). It re-sends to every CC on that row. Reminders never go to CCs.
- **FYI sent at** in the Recipients tab records when a row's FYIs all went out.

From: the account that runs the Sheet, or any verified Gmail "Send mail as" alias on it. Sending needs Gmail permission:
run **Survey tool > Set up** once after this update and approve.
