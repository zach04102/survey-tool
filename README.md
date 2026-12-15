# survey-tool

UniteGPS survey tool: build surveys in the admin side, send each person a private link, and collect answers in a Google Sheet.

- **Survey page:** `https://zach04102.github.io/survey-tool/?d=<token>` (what recipients open)
- **Admin side:** `https://zach04102.github.io/survey-tool/#/admin` (needs the admin key: in the Sheet, *Survey tool > Show admin key*)

## How it fits together

| Part | Where | What it does |
| --- | --- | --- |
| Page + admin (React) | `app/` → GitHub Pages | Survey page and builder. Built and published by `.github/workflows/pages.yml` on every push to `main`. |
| Backend (Apps Script) | `backend/Code.gs` → pasted into the Sheet's Apps Script | Stores surveys, recipients and responses in the Sheet; sends emails. |
| Data | Google Sheet "yellow. Transition Sign-ups" | **Surveys** tab (one row per survey, with its definition), **Settings**, and a Recipients + Responses tab per survey. |

Surveys are plain data (see `app/src/survey/types.ts`), so the builder edits them and the Sheet stores them. `app/src/survey/core.js` holds the rules, validation and text templates; the page imports it and `scripts/build-gs.mjs` copies it into `Code.gs`, so both sides behave the same.

## Writing surveys with Claude

Ask Claude for a survey and paste its JSON block into **New survey > Start from: A survey I paste in**. It's checked, saved as a Draft and opened in the builder. The instructions Claude follows are in `docs/survey-writer-skill.md` (also available as the *survey-writer* skill); `docs/example-pasted-survey.md` is a sample.

## Changing things

- **A survey's questions, text or emails:** use the admin side. No code changes.
- **The page or admin side:** edit `app/`, push to `main`. Live in about 2 minutes. A failed build publishes nothing.
- **The backend:** edit `backend/Code.src.gs` (or `core.js`), then `node scripts/build-gs.mjs` and `node --test backend/test/backend.test.mjs`. Paste `backend/Code.gs` into the Apps Script editor, save, then **Deploy > Manage deployments > pencil > Version: New version > Deploy** (keeps the same /exec URL; access must stay *Anyone*). Then run `exportScriptSource` so the Drive copy matches.

## Local development

```
cd app && npm install && npm run dev       # page at http://localhost:5173/survey-tool/
node scripts/build-gs.mjs && node --test backend/test/backend.test.mjs
node backend/test/server.mjs 8790          # real Code.gs on an in-memory sheet, for browser tests
```
