# Backend (Apps Script)

`Code.gs` is generated: edit `Code.src.gs`, then run `node scripts/build-gs.mjs` from the repo root.

**First install / upgrade from the yellow. sign-up script**

1. In the Sheet: Extensions > Apps Script. Replace everything in `Code.gs` with this folder's `Code.gs`. Keep `SourceExport.gs`. `Index.html` and `Styles.html` are no longer used and can be deleted.
2. Save, pick `setupSurveyTool` in the function menu, Run. It adds the **Surveys** tab, moves the yellow. sign-up in as the first survey (reusing the Districts and Responses tabs and every token), and creates the admin key. The key is printed in the Execution log. Later, reopen the Sheet and use **Survey tool > Show admin key**.
3. Deploy > Manage deployments > pencil > Version: New version > Deploy.

`test/` runs this code against an in-memory spreadsheet: `node --test backend/test/backend.test.mjs`.
