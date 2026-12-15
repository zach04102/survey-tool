// Writes this project's full source to a text file in Drive so Claude can read the current version.
// Runs on its own every 10 minutes (run setupSourceExport() once) and only rewrites the file when the
// code has changed, so pasting in a new file is picked up within 10 minutes with nothing to run by hand.
// exportScriptSource() can still be run from the editor to export right away.
// Needs the https://www.googleapis.com/auth/script.scriptapp scope in appsscript.json for the trigger.

function exportScriptSource() {
  const changed = exportSourceIfChanged_(true);
  Logger.log(changed ? 'Source exported.' : 'No change since the last export; file rewritten anyway.');
}

// Time-based trigger handler.
function autoExportScriptSource() {
  try { exportSourceIfChanged_(false); }
  catch (err) { console.error('source export: ' + err); }
}

// Run once from the editor to schedule the automatic export.
function setupSourceExport() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'autoExportScriptSource')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('autoExportScriptSource').timeBased().everyMinutes(10).create();
  exportSourceIfChanged_(true);
  Logger.log('autoExportScriptSource scheduled every 10 minutes.');
}

function exportSourceIfChanged_(force) {
  const res = UrlFetchApp.fetch(
    'https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + '/content',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) throw new Error('Source export failed: ' + res.getContentText());

  const ext = { SERVER_JS: 'gs', HTML: 'html', JSON: 'json' };
  const text = (JSON.parse(res.getContentText()).files || [])
    .map(f => '// ===== ' + f.name + '.' + (ext[f.type] || 'txt') + ' =====\n' + f.source)
    .join('\n\n');

  const props = PropertiesService.getScriptProperties();
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
  const changed = props.getProperty('SOURCE_EXPORT_HASH') !== hash;
  if (!changed && !force) return false;

  let file = null;
  const id = props.getProperty('SOURCE_EXPORT_FILE_ID');
  if (id) { try { file = DriveApp.getFileById(id); } catch (e) { file = null; } }
  if (file) {
    file.setContent(text);
  } else {
    file = DriveApp.createFile('Survey Tool (auto-export).txt', text, MimeType.PLAIN_TEXT);
    props.setProperty('SOURCE_EXPORT_FILE_ID', file.getId());
  }
  props.setProperty('SOURCE_EXPORT_HASH', hash);
  props.setProperty('SOURCE_EXPORT_AT', new Date().toISOString());
  return changed;
}
