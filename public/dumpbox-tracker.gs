/**
 * Job-search Google Sheet ⇄ DumpBox Applications. A Google Apps Script that runs in your own Google account.
 *
 * Sheet → DumpBox: an edited row is sent the moment you edit it (installable On edit trigger), and every row is
 *                  checked every FULL_SYNC_EVERY_MINUTES (catches edits On edit cannot see: other scripts, API, deletes).
 * DumpBox → Sheet: every PULL_EVERY_MINUTES the script fetches rows added or changed in DumpBox and writes them into
 *                  the right tab: new rows at the bottom; in existing rows only the cells changed in DumpBox, and
 *                  only where the sheet still has the old value (a sheet edit is never written over). An opportunity
 *                  already in the sheet only gets its empty cells filled. Writes made by a script never fire
 *                  On edit, so nothing goes round in circles.
 * Never touched: the Dashboard tab, Row 1 headers, cells with formulas, data validation and formatting.
 *
 * Setup (DumpBox → Settings → Applications shows the same steps):
 *   1. Make sync key → Copy script. In the sheet: Extensions → Apps Script, replace everything, save.
 *   2. Choose installTriggers → Run → allow access. It also runs the first full sync.
 */

const CONFIG = {
  API: 'https://dumpbox-app.vercel.app',
  SYNC_KEY: 'PASTE_SYNC_KEY',
  // Empty = the sheet this script is attached to (Extensions → Apps Script). "Copy script" fills in your sheet's ID.
  SHEET_ID: '',
  // How often DumpBox changes are written into the sheet: 1, 5, 10, 15 or 30 minutes.
  // 5 keeps the script well inside Google's 90 minutes a day of trigger time (your Gmail script uses some too).
  PULL_EVERY_MINUTES: 5,
  // How often every row is checked: 15 or 30 minutes.
  FULL_SYNC_EVERY_MINUTES: 30,
};

// Tabs that sync: name → ID prefix and the columns used to spot the same opportunity twice.
const TABS = {
  'AI Job Pipeline': { prefix: 'AI', title: 'Company', subtitle: 'Role', url: 'Job URL' },
  'Contract & Part-Time': { prefix: 'OPP', title: 'Client / Company', subtitle: 'Role / Work', url: 'URL' },
  'Startup Outreach': { prefix: 'LEAD', title: 'Startup', subtitle: 'Role / Need', url: 'Website' },
  'Cold Email Jobs': { prefix: 'CE', title: 'Company', subtitle: 'Role', url: 'Website' },
  'Manual Applications': { prefix: 'JOB', title: 'Company', subtitle: 'Role', url: 'Job URL' },
};

const BATCH = 300;
const ID_RE = /^[A-Z]{1,8}-\d{1,7}$/;

// ───────────────────────── Run these ─────────────────────────

/** Run once. Sets up the triggers and does the first full sync. Running it again replaces the triggers. */
function installTriggers() {
  checkConfig_();
  const mine = ['handleSheetEdit', 'pullFromDumpBox', 'syncAllTabs'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('handleSheetEdit').forSpreadsheet(book_()).onEdit().create();
  ScriptApp.newTrigger('pullFromDumpBox').timeBased().everyMinutes(CONFIG.PULL_EVERY_MINUTES).create();
  ScriptApp.newTrigger('syncAllTabs').timeBased().everyMinutes(CONFIG.FULL_SYNC_EVERY_MINUTES).create();
  Logger.log('Triggers installed: live edits, DumpBox changes every ' + CONFIG.PULL_EVERY_MINUTES + ' min, full check every ' + CONFIG.FULL_SYNC_EVERY_MINUTES + ' min.');
  syncAllTabs();
  pullFromDumpBox();
}

/** Installable On edit trigger: sends the edited rows of a tracked tab right away. */
function handleSheetEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  if (!TABS[name]) return; // Dashboard and any other tab
  const first = Math.max(2, e.range.getRow());
  const last = Math.min(e.range.getLastRow(), first + 499);
  if (last < first) return; // only Row 1 was edited
  // Same lock as the timed syncs, so a new ID here and a row added by the pull never collide.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) { Logger.log('Busy; the next full sync sends this edit.'); return; }
  try {
    const headers = headers_(sheet);
    assignMissingIds_(sheet, headers, first, last);
    const rows = readRows_(sheet, headers, first, last - first + 1).filter(function (r) { return r.record_id; });
    if (rows.length) post_('/v1/tracker/sync/push', { tab: name, rows: rows });
  } catch (err) {
    Logger.log('Could not send the edit now (the next full sync sends it): ' + err);
  } finally {
    lock.releaseLock();
  }
}

/** Every row of every tracked tab. Rows deleted in the sheet are hidden in DumpBox. */
function syncAllTabs() {
  checkConfig_();
  withLock_(function () {
    const book = book_();
    Object.keys(TABS).forEach(function (name) {
      const sheet = book.getSheetByName(name);
      if (!sheet) { Logger.log('Tab not found: ' + name); return; }
      const headers = headers_(sheet);
      const lastRow = sheet.getLastRow();
      if (lastRow >= 2) assignMissingIds_(sheet, headers, 2, lastRow);
      const rows = lastRow >= 2 ? readRows_(sheet, headers, 2, lastRow - 1).filter(function (r) { return r.record_id; }) : [];
      const ids = rows.map(function (r) { return r.record_id; });
      const totals = { created: 0, updated: 0, removed: 0 };
      for (let i = 0; i < rows.length || i === 0; i += BATCH) {
        const part = rows.slice(i, i + BATCH);
        const lastPart = i + BATCH >= rows.length;
        const res = post_('/v1/tracker/sync/push', lastPart ? { tab: name, rows: part, all_ids: ids } : { tab: name, rows: part });
        totals.created += res.created || 0; totals.updated += res.updated || 0; totals.removed += res.removed || 0;
        if (!rows.length) break;
      }
      Logger.log(name + ': ' + rows.length + ' rows · new ' + totals.created + ' · updated ' + totals.updated + ' · removed ' + totals.removed);
    });
  });
}

/** Writes rows added or changed in DumpBox into the sheet. */
function pullFromDumpBox() {
  checkConfig_();
  withLock_(function () {
    const res = get_('/v1/tracker/sync/pull');
    const items = res.rows || [];
    if (!items.length) return;
    const book = book_();
    const acks = [];
    const byTab = {};
    const sendBack = {}; // tab name → sheet rows whose final values differ from what DumpBox sent
    items.forEach(function (it) { (byTab[it.tab_name] = byTab[it.tab_name] || []).push(it); });
    Object.keys(byTab).forEach(function (name) {
      const sheet = book.getSheetByName(name);
      if (!sheet || !TABS[name]) {
        byTab[name].forEach(function (it) { acks.push({ id: it.id, version: it.version, error: 'Tab "' + name + '" not found in the sheet' }); });
        return;
      }
      const headers = headers_(sheet);
      const index = index_(sheet, headers, name);
      // New IDs go above every ID in the sheet, in DumpBox (hidden rows too) and in this batch.
      index.maxId = Math.max(index.maxId, (res.max_ids && res.max_ids[name]) || 0);
      byTab[name].forEach(function (it) {
        const hit = /-(\d+)$/.exec(it.record_id || '');
        if (hit) index.maxId = Math.max(index.maxId, Number(hit[1]));
      });
      byTab[name].forEach(function (it) {
        try {
          const ack = writeItem_(sheet, headers, index, name, it);
          if (ack.sendBack) (sendBack[name] = sendBack[name] || []).push(ack.sheet_row);
          delete ack.sendBack;
          acks.push(ack);
        } catch (err) {
          acks.push({ id: it.id, version: it.version, error: String(err).slice(0, 300) });
        }
      });
    });
    const out = post_('/v1/tracker/sync/ack', { items: acks });
    Logger.log('Wrote ' + out.acked + ' row(s) from DumpBox' + (out.problems && out.problems.length ? '\n' + out.problems.join('\n') : ''));
    // Rows where the sheet kept its own values (its edits, cells DumpBox left empty): send them so both sides match.
    Object.keys(sendBack).forEach(function (name) {
      const sheet = book.getSheetByName(name);
      const headers = headers_(sheet);
      const rows = [];
      sendBack[name].forEach(function (r) { rows.push.apply(rows, readRows_(sheet, headers, r, 1)); });
      const ready = rows.filter(function (r) { return r.record_id; });
      if (ready.length) post_('/v1/tracker/sync/push', { tab: name, rows: ready });
    });
  });
}

// ───────────────────────── Reading the sheet ─────────────────────────

function headers_(sheet) {
  const lastCol = sheet.getLastColumn();
  return sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
}

function readRows_(sheet, headers, startRow, count) {
  if (count <= 0) return [];
  const values = sheet.getRange(startRow, 1, count, headers.length).getDisplayValues();
  const out = [];
  values.forEach(function (row, i) {
    const id = String(row[0] || '').trim().toUpperCase();
    const data = {};
    let any = false;
    for (let c = 1; c < headers.length; c++) {
      if (!headers[c]) continue;
      const v = String(row[c] == null ? '' : row[c]).trim();
      data[headers[c]] = v;
      if (v) any = true;
    }
    if (!any && !id) return; // empty row
    out.push({ record_id: ID_RE.test(id) ? id : '', sheet_row: startRow + i, data: data });
  });
  return out;
}

/** Rows with content but no ID in column A get the next ID (AI-242 …). A script write does not fire On edit. */
function assignMissingIds_(sheet, headers, first, last) {
  const meta = TABS[sheet.getName()];
  const n = last - first + 1;
  const block = sheet.getRange(first, 1, n, headers.length).getDisplayValues();
  const missing = [];
  block.forEach(function (row, i) {
    if (String(row[0] || '').trim()) return;
    const hasContent = row.slice(1).some(function (v) { return String(v).trim() !== ''; });
    if (hasContent) missing.push(first + i);
  });
  if (!missing.length) return;
  let next = maxId_(sheet) + 1;
  missing.forEach(function (r) {
    sheet.getRange(r, 1).setValue(meta.prefix + '-' + pad_(next++));
  });
}

function maxId_(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  return sheet.getRange(2, 1, last - 1, 1).getDisplayValues().reduce(function (m, r) {
    const hit = /-(\d+)$/.exec(String(r[0] || ''));
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
}

function pad_(n) {
  return String(n).length >= 3 ? String(n) : ('00' + n).slice(-3);
}

/** Where each ID, link and company + role sits in the tab. */
function index_(sheet, headers, name) {
  const meta = TABS[name];
  const last = sheet.getLastRow();
  const idx = { byId: {}, byUrl: {}, byCr: {}, maxId: 0 };
  if (last < 2) return idx;
  const rows = sheet.getRange(2, 1, last - 1, headers.length).getDisplayValues();
  const cT = headers.indexOf(meta.title), cS = headers.indexOf(meta.subtitle), cU = headers.indexOf(meta.url);
  rows.forEach(function (row, i) {
    const r = i + 2;
    const id = String(row[0] || '').trim().toUpperCase();
    if (id) {
      idx.byId[id] = r;
      const hit = /-(\d+)$/.exec(id);
      if (hit) idx.maxId = Math.max(idx.maxId, Number(hit[1]));
    }
    if (cU >= 0) { const u = normUrl_(row[cU]); if (u) idx.byUrl[u] = r; }
    if (cT >= 0 && cS >= 0) { const k = crKey_(row[cT], row[cS]); if (k) idx.byCr[k] = r; }
  });
  return idx;
}

// ───────────────────────── Writing a DumpBox row ─────────────────────────

function writeItem_(sheet, headers, idx, name, it) {
  const meta = TABS[name];
  const want = it.data || {};
  const base = it.base || null; // the row as both sides last agreed on it (null for a row new in DumpBox)
  const cols = it.columns || headers.slice(1);
  let recordId = it.record_id;
  let row = idx.byId[recordId] || 0;
  let merged = false; // a row new in DumpBox that the sheet already has: fill its empty cells only

  if (row && it.is_new) {
    // That ID is already used in the sheet: same opportunity, or someone else's row that got the ID first?
    const current = sheet.getRange(row, 1, 1, headers.length).getDisplayValues()[0];
    const cT = headers.indexOf(meta.title), cS = headers.indexOf(meta.subtitle);
    const sameOne = cT >= 0 && current[cT] && crKey_(current[cT], cS >= 0 ? current[cS] : '') === crKey_(want[meta.title] || '', want[meta.subtitle] || '');
    if (sameOne) merged = true;
    else row = 0, recordId = '';
  }
  if (!row && it.is_new) {
    // Same link or same company + role already in the sheet → that row keeps its ID and its values.
    const u = normUrl_(want[meta.url] || '');
    const k = crKey_(want[meta.title] || '', want[meta.subtitle] || '');
    const dup = (u && idx.byUrl[u]) || (k && idx.byCr[k]) || 0;
    if (dup) {
      row = dup;
      merged = true;
      const dupId = String(sheet.getRange(dup, 1).getDisplayValue() || '').trim().toUpperCase();
      if (dupId) recordId = dupId;
    }
  }
  if (!recordId || (!row && idx.byId[recordId])) {
    idx.maxId += 1;
    recordId = meta.prefix + '-' + pad_(idx.maxId);
  }

  let sendBack = merged;
  if (!row) {
    // New row under the last row that has anything in it right now. Validation and formats carry over to it.
    row = Math.max(sheet.getLastRow(), 1) + 1;
    const line = headers.map(function (h, c) { return c === 0 ? recordId : (cols.indexOf(h) >= 0 ? safe_(want[h] || '') : ''); });
    sheet.getRange(row, 1, 1, headers.length).setValues([line]);
  } else {
    // Existing row, read again just before writing. Never touches formulas or Row 1.
    const range = sheet.getRange(row, 1, 1, headers.length);
    const shown = range.getDisplayValues()[0];
    const formulas = range.getFormulas()[0];
    if (!String(shown[0] || '').trim()) sheet.getRange(row, 1).setValue(recordId);
    for (let c = 1; c < headers.length; c++) {
      const h = headers[c];
      if (!h || cols.indexOf(h) < 0 || formulas[c]) continue;
      const v = want[h] || '';
      const now = String(shown[c]).trim();
      if (now === v) continue;
      if (merged) {
        if (now === '') sheet.getRange(row, c + 1).setValue(safe_(v));
        continue;
      }
      if (base) {
        const old = base[h] || '';
        if (v === old || now !== old) {
          // DumpBox did not change this cell, or the sheet changed it too: the sheet's value stays and goes back.
          sendBack = true;
          continue;
        }
      }
      sheet.getRange(row, c + 1).setValue(safe_(v));
    }
  }
  idx.byId[recordId] = row;
  const k2 = crKey_(want[meta.title] || '', want[meta.subtitle] || '');
  if (k2) idx.byCr[k2] = row;
  const u2 = normUrl_(want[meta.url] || '');
  if (u2) idx.byUrl[u2] = row;
  const ack = { id: it.id, version: it.version, record_id: recordId, sheet_row: row, sendBack: sendBack };
  if (merged) ack.merged = true;
  return ack;
}

/** Text that starts like a formula (=, +, -, @) is written as plain text, e.g. a phone number "+91 …". */
function safe_(v) {
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

// ───────────────────────── Helpers ─────────────────────────

const TRACKING_ = /^(utm_.*|from|trackingid|refid|trk|trkinfo|ref|source|src|gclid|fbclid|mc_cid|mc_eid|lipi|origin|currentjobid|position|pagenum|ebp|_l|si)$/i;

/** Same rule as DumpBox: no tracking parameters, no fragment, no "www.", no trailing slash, lower case. */
function normUrl_(raw) {
  let v = String(raw || '').trim();
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  const m = /^https?:\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?/i.exec(v);
  if (!m || m[1].indexOf('.') < 0) return '';
  const host = m[1].toLowerCase().replace(/^www\./, '');
  const path = m[2].replace(/\/+$/, '');
  const params = (m[3] || '').replace(/^\?/, '').split('&').filter(function (p) {
    return p && !TRACKING_.test(decodeURIComponent(p.split('=')[0] || ''));
  }).sort();
  return (host + path + (params.length ? '?' + params.join('&') : '')).toLowerCase();
}

function crKey_(company, role) {
  const n = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  const c = n(company), r = n(role);
  return c && r ? c + '|' + r : '';
}

function request_(method, path, body) {
  const res = UrlFetchApp.fetch(CONFIG.API.replace(/\/$/, '') + path, {
    method: method,
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + CONFIG.SYNC_KEY },
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code === 401) throw new Error('DumpBox refused the sync key. Make a new one in DumpBox → Settings → Applications and copy the script again.');
  if (code >= 300) throw new Error('DumpBox answered ' + code + ': ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
function post_(path, body) { return request_('post', path, body); }
function get_(path) { return request_('get', path); }

function book_() {
  return CONFIG.SHEET_ID ? SpreadsheetApp.openById(CONFIG.SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { Logger.log('Another sync is running; skipped.'); return; }
  try { fn(); } finally { lock.releaseLock(); }
}

function checkConfig_() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(CONFIG.SYNC_KEY)) throw new Error('Put your sync key in SYNC_KEY (DumpBox → Settings → Applications → Copy script fills it in).');
  if ([1, 5, 10, 15, 30].indexOf(CONFIG.PULL_EVERY_MINUTES) < 0) throw new Error('PULL_EVERY_MINUTES must be 1, 5, 10, 15 or 30.');
  if ([15, 30].indexOf(CONFIG.FULL_SYNC_EVERY_MINUTES) < 0) throw new Error('FULL_SYNC_EVERY_MINUTES must be 15 or 30.');
}
