# Backend (Apps Script)

`Code.gs` is generated: edit `Code.src.gs`, then run `node scripts/build-gs.mjs` from the repo root.

**First install / upgrade from the yellow. sign-up script**

1. In the Sheet: Extensions > Apps Script. Replace everything in `Code.gs` with this folder's `Code.gs`, and `SourceExport.gs` with this folder's `SourceExport.gs`. `Index.html` and `Styles.html` are no longer used and can be deleted.
   - Project Settings > tick "Show appsscript.json manifest file in editor", then replace `appsscript.json` with this folder's copy (it adds the `script.scriptapp` scope the export's timer needs).
   - Run `setupSourceExport` once and approve the new permission. From then on the source export refreshes itself every 10 minutes when the code changes; `exportScriptSource` still exports right away.
2. Save, pick `setupSurveyTool` in the function menu, Run. It adds the **Surveys** tab, moves the yellow. sign-up in as the first survey (reusing the Districts and Responses tabs and every token), and creates the admin key. The key is printed in the Execution log. Later, reopen the Sheet and use **Survey tool > Show admin key**.
3. Deploy > Manage deployments > pencil > Version: New version > Deploy.

**Automatic deploys.** `.github/workflows/apps-script.yml` pushes `Code.gs`, `SourceExport.gs` and `appsscript.json` into the Apps Script project and updates the live deployment on every push to main that touches the backend. It needs the `CLASP_TOKEN` secret and the `APPS_SCRIPT_ID` and `APPS_SCRIPT_DEPLOYMENT_ID` repo variables; until they're set it does nothing. When new code needs a setup function run or new permissions approved, run the workflow by hand with "Update the live web app" unticked, run the function in the editor, then run it again ticked.

`test/` runs this code against an in-memory spreadsheet: `node --test backend/test/backend.test.mjs`.
