// main.js 
const { startTunnel, stopTunnel, isTunnelRunning } = require('./ssh/tunnel');
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
app.setName('iconet-reports');
app.setAppUserModelId('mx.iconet.reports');

const path = require('path');
const fs = require('fs');
require('dotenv').config();

const { verifyLogin } = require('./auth/auth');
const { getAllowedGroupIds, isSuperUser } = require('./auth/rbac');

const { getPool } = require('./db/pool');

const {
  // Base dashboard
  getUserMetrics,
  getGroupMetrics,
  listUsers,
  listGroups,
  listCategories,
  getUserHeatmap,
  getGroupHeatmap,
  getUserTicketTimes,
  getGroupTicketTimes,

  // RBAC helpers
  listUsersByGroupIds,
  listGroupsByIds,
  userIdIsInAllowedGroups,

  // Compare V1
  getGlpiNormalCompare,
  getBitacoraCompare,
  listBitacoraCategoryNames,
  getEvaluacionesCompare
} = require('./db/queries');

//AQUÍ ESTÁ SOLO ES DAR CTR + Z
const { runPythonChart } = require('./python/run_python');
// --- exports util (PDF/CSV/XLSX) ---
const exportsPath = path.join(__dirname, 'util', 'exports');
console.log('[DEBUG] exports resolved =>', require.resolve(exportsPath));

const exportsMod = require(exportsPath);
console.log('[DEBUG] util/exports keys:', Object.keys(exportsMod));

const exportCSV  = exportsMod.exportCSV;
const exportXLSX = exportsMod.exportXLSX;
const exportPDF  = exportsMod.exportPDF;

console.log('[DEBUG] exportPDF typeof:', typeof exportPDF);



// -----------------------------
// Auth + RBAC (sesión en memoria)
// -----------------------------
let mainWindow = null;
let loginWindow = null;
let compareWindow = null;
let currentUser = null;

function requireAuth() {
  if (!currentUser) {
    const err = new Error('UNAUTHORIZED');
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  const role = String(currentUser.role || '').toUpperCase().trim();
  const isAdmin = (role === 'ADMIN' || role === 'ADFI' || role === 'ADMINISTRADOR');
  const isCoord =
    (role === 'COORD' || role === 'COORDINADOR' ||
      role.indexOf('COORD_') === 0 || role.indexOf('COORDINADOR_') === 0);

  if (!isAdmin && !isCoord) {
    const err = new Error('FORBIDDEN');
    err.code = 'FORBIDDEN';
    throw err;
  }
}

function canSeeAdvancedComparatives() {
  requireAuth();
  const role = String(currentUser.role || '').toUpperCase().trim();
  if (role === 'ADMIN' || role === 'ADMINISTRADOR' || role === 'ADFI') return true;
  if (role.indexOf('TISO') >= 0) return true;
  return false;
}

function getAllowedOrNull() {
  requireAuth();
  return getAllowedGroupIds(currentUser); // null=all, []=none, [ids]=allowlist
}

function assertGroupAllowed(groupId) {
  const allowed = getAllowedOrNull();
  if (allowed === null) return;

  const gid = Number(groupId);
  if (!Number.isFinite(gid)) {
    const err = new Error('INVALID_GROUP_ID');
    err.code = 'INVALID_GROUP_ID';
    throw err;
  }

  for (let i = 0; i < allowed.length; i++) {
    if (Number(allowed[i]) === gid) return;
  }
  const err = new Error('FORBIDDEN');
  err.code = 'FORBIDDEN';
  throw err;
}

async function assertUserAllowed(pool, userId) {
  const allowed = getAllowedOrNull();
  if (allowed === null) return;

  const ok = await userIdIsInAllowedGroups(pool, userId, allowed);
  if (!ok) {
    const err = new Error('FORBIDDEN');
    err.code = 'FORBIDDEN';
    throw err;
  }
}

async function filterUserIdsByRBAC(pool, userIds) {
  if (isSuperUser(currentUser)) return userIds;

  const allowed = getAllowedOrNull();
  if (allowed === null) return userIds;

  const out = [];
  for (let i = 0; i < userIds.length; i++) {
    const uid = Number(userIds[i]);
    if (!Number.isFinite(uid) || uid <= 0) continue;
    const ok = await userIdIsInAllowedGroups(pool, uid, allowed);
    if (ok) out.push(uid);
  }
  return out;
}

// -----------------------------
// Windows
// -----------------------------
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1300,
    height: 840,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  return mainWindow;
}

function createLoginWindow() {
  loginWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    resizable: true,
    backgroundColor: '#0b1f3a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  loginWindow.loadFile(path.join(__dirname, 'renderer', 'login.html'));

  loginWindow.once('ready-to-show', function () {
    try { loginWindow.maximize(); } catch (e) {}
    loginWindow.show();
  });

  return loginWindow;
}

function createCompareWindow() {
  if (compareWindow && !compareWindow.isDestroyed()) {
    compareWindow.focus();
    return compareWindow;
  }

  compareWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: true,
    title: 'ICONET REPORTS · Comparativos',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  compareWindow.on('closed', function () {
    compareWindow = null;
  });

  compareWindow.loadFile(path.join(__dirname, 'renderer', 'compare.html'));
  return compareWindow;
}

function safeRemoveHandler(name) {
  try { ipcMain.removeHandler(name); } catch (e) {}
}

// -----------------------------
// App lifecycle
// -----------------------------
app.whenReady().then(function () {

  // === AUTO SSH TUNNEL (controlado por .env) ===
  // Requiere que arriba tengas:
  // const { startTunnel } = require('./ssh/tunnel');
  // y en .env: SSH_ENABLE_TUNNEL=1 + SSH_HOST + SSH_USER + SSH_KEY + puertos
  if (String(process.env.SSH_ENABLE_TUNNEL || '') === '1') {
    const cfg = {
      host: process.env.SSH_HOST,
      user: process.env.SSH_USER,
      keyPath: String(process.env.SSH_KEY || '').replace(/%USERPROFILE%/g, process.env.USERPROFILE || ''),
      localPort: process.env.SSH_LOCAL_PORT || 3307,
      remoteHost: process.env.SSH_REMOTE_HOST || '127.0.0.1',
      remotePort: process.env.SSH_REMOTE_PORT || 3306
    };

    const r = startTunnel(cfg);
    if (!r || r.ok !== true) {
      console.error('[TUNNEL] No se pudo iniciar:', (r && r.error) ? r.error : 'Error desconocido');
    } else {
      console.log('[TUNNEL] iniciado:', `${cfg.user}@${cfg.host} -> 127.0.0.1:${cfg.localPort}`);
    }
  }

  // === Ventana Login (igual que tu lógica actual) ===
  const win = createLoginWindow();
  win.on('closed', function () {
    if (!currentUser) app.quit();
  });

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (currentUser) createMainWindow();
      else createLoginWindow();
    }
  });

});
app.on('before-quit', () => { try { stopTunnel(); } catch (e) {} });


app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// -----------------------------
// IPC: Auth
// -----------------------------
safeRemoveHandler('auth:login');
safeRemoveHandler('auth:me');
safeRemoveHandler('auth:logout');

ipcMain.handle('auth:login', async function (e, payload) {
  payload = payload || {};
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');

  const result = await verifyLogin(username, password);
  if (!result || !result.ok) return result;

  currentUser = result.user;

  const wins = BrowserWindow.getAllWindows();
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    const url = String(w.webContents.getURL() || '');
    if (url.indexOf('login.html') >= 0) {
      try { w.close(); } catch (err) {}
    }
  }

  createMainWindow();
  return { ok: true, user: currentUser };
});

ipcMain.handle('auth:me', async function () {
  if (!currentUser) return { ok: false };
  return { ok: true, user: currentUser };
});

ipcMain.handle('auth:logout', async function () {
  currentUser = null;
  const wins = BrowserWindow.getAllWindows();
  for (let i = 0; i < wins.length; i++) {
    try { wins[i].close(); } catch (e) {}
  }
  createLoginWindow();
  return { ok: true };
});

// -----------------------------
// IPC: Open Compare
// -----------------------------
safeRemoveHandler('ui:openCompare');

ipcMain.handle('ui:openCompare', async function () {
  requireAuth();
  createCompareWindow();
  return { ok: true };
});

// -----------------------------
// IPC: Listados (RBAC)
// -----------------------------
safeRemoveHandler('db:listUsers');
safeRemoveHandler('db:listGroups');
safeRemoveHandler('db:listCategories');

ipcMain.handle('db:listUsers', async function () {
  requireAuth();
  const pool = getPool();
  const allowed = getAllowedGroupIds(currentUser);

  if (allowed === null) return listUsers(pool);
  return listUsersByGroupIds(pool, allowed);
});

ipcMain.handle('db:listGroups', async function () {
  requireAuth();
  const pool = getPool();
  const allowed = getAllowedGroupIds(currentUser);

  if (allowed === null) return listGroups(pool);
  return listGroupsByIds(pool, allowed);
});

ipcMain.handle('db:listCategories', async function () {
  requireAuth();
  return listCategories(getPool());
});

// -----------------------------
// IPC: Reportes base (RBAC)
// -----------------------------
safeRemoveHandler('db:getMetrics');
safeRemoveHandler('db:getHeatmap');
safeRemoveHandler('db:getTicketTimes');

ipcMain.handle('db:getMetrics', async function (e, p) {
  requireAuth();
  const pool = getPool();

  p = p || {};
  const mode = String(p.mode || '');
  const id = p.id;

  if (!mode || !id) throw new Error('Parámetros incompletos');

  if (mode === 'group') {
    assertGroupAllowed(id);
    return getGroupMetrics(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  if (mode === 'user') {
    if (!isSuperUser(currentUser)) {
      await assertUserAllowed(pool, id);
    }
    return getUserMetrics(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  throw new Error('Modo inválido');
});

ipcMain.handle('db:getHeatmap', async function (e, p) {
  requireAuth();
  const pool = getPool();

  p = p || {};
  const mode = String(p.mode || '');
  const id = p.id;

  if (!mode || !id) throw new Error('Parámetros incompletos');

  if (mode === 'group') {
    assertGroupAllowed(id);
    return getGroupHeatmap(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  if (mode === 'user') {
    if (!isSuperUser(currentUser)) {
      await assertUserAllowed(pool, id);
    }
    return getUserHeatmap(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  throw new Error('Modo inválido');
});

ipcMain.handle('db:getTicketTimes', async function (e, p) {
  requireAuth();
  const pool = getPool();

  p = p || {};
  const mode = String(p.mode || '');
  const id = p.id;

  if (!mode || !id) throw new Error('Parámetros incompletos');

  if (mode === 'group') {
    assertGroupAllowed(id);
    return getGroupTicketTimes(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  if (mode === 'user') {
    if (!isSuperUser(currentUser)) {
      await assertUserAllowed(pool, id);
    }
    return getUserTicketTimes(pool, id, p.date_from, p.date_to, p.statuses, p.category_id);
  }

  throw new Error('Modo inválido');
});

// -----------------------------
// IPC: Python chart
// IMPORTANTE: la ventana principal usa 'py:chart'
// y comparativos puede usar 'api:pyChart'. Registramos ambos.
// -----------------------------
safeRemoveHandler('py:chart');
safeRemoveHandler('api:pyChart');

ipcMain.handle('py:chart', async function (e, p) {
  try {
    requireAuth();
    return await runPythonChart(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
});

ipcMain.handle('api:pyChart', async function (e, p) {
  try {
    requireAuth();
    return await runPythonChart(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
});

// -----------------------------
// IPC: Exportaciones base (diálogo)
// -----------------------------
safeRemoveHandler('util:exportCSV');
safeRemoveHandler('util:exportXLSX');
safeRemoveHandler('util:exportPDF');

ipcMain.handle('util:exportCSV', async function (e, p) {
  const win = BrowserWindow.getFocusedWindow();
  const save = await dialog.showSaveDialog(win, {
    title: 'Guardar reporte CSV',
    defaultPath: 'reporte_glpi.csv',
    filters: [{ name: 'Archivo CSV', extensions: ['csv'] }]
  });
  if (save.canceled || !save.filePath) return { ok: false, canceled: true };
  return exportCSV(p && p.rows ? p.rows : [], save.filePath);
});

ipcMain.handle('util:exportXLSX', async function (e, p) {
  const win = BrowserWindow.getFocusedWindow();
  const save = await dialog.showSaveDialog(win, {
    title: 'Guardar reporte Excel',
    defaultPath: 'reporte_glpi.xlsx',
    filters: [{ name: 'Libro de Excel', extensions: ['xlsx'] }]
  });
  if (save.canceled || !save.filePath) return { ok: false, canceled: true };
  return exportXLSX(p && p.rows ? p.rows : [], save.filePath);
});

//ESTO TAMBIÉN CAMBIA SOLO HAY QUE DAR TAMBIÉN CTRL + Z
// util:exportPDF (PDFKit)
try { ipcMain.removeHandler('util:exportPDF'); } catch (e) {}

ipcMain.handle('util:exportPDF', async function (e, p) {
  try {
    requireAuth();

    const win = BrowserWindow.getFocusedWindow();
    const save = await dialog.showSaveDialog(win, {
      title: 'Guardar reporte PDF',
      defaultPath: 'reporte_glpi.pdf',
      filters: [{ name: 'Documento PDF', extensions: ['pdf'] }]
    });

    if (save.canceled || !save.filePath) return { ok: false, canceled: true };

    p = p || {};
    return await exportPDF({
      rows: (p && p.rows) ? p.rows : [],
      title: (p && p.title) ? p.title : 'Reporte GLPI',
      logoPath: (p && p.logoPath) ? p.logoPath : null,
      chartBase64: (p && p.chartBase64) ? p.chartBase64 : null,
      table: (p && p.table) ? p.table : null,
      targetPath: save.filePath
    });
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
});


// -----------------------------
// IPC: COMPARE API (V1) - names api:*
// -----------------------------
safeRemoveHandler('api:getGlpiNormalCompare');
safeRemoveHandler('api:getBitacoraCompare');
safeRemoveHandler('api:getEvaluacionesCompare');
safeRemoveHandler('api:listBitacoraCategoryNames');

ipcMain.handle('api:getGlpiNormalCompare', async function (event, payload) {
  try {
    requireAuth();
    payload = payload || {};

    const pool = getPool();
    const userIds = Array.isArray(payload.userIds) ? payload.userIds : [];
    const date_from = payload.date_from || null;
    const date_to = payload.date_to || null;
    const statuses = Array.isArray(payload.statuses) ? payload.statuses : [];

    const filtered = await filterUserIdsByRBAC(pool, userIds);

    const rows = await getGlpiNormalCompare(pool, filtered, date_from, date_to, statuses);
    return { ok: true, rows: rows || [] };
  } catch (e) {
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
});

ipcMain.handle('api:listBitacoraCategoryNames', async function () {
  try {
    if (!canSeeAdvancedComparatives()) {
      const err = new Error('FORBIDDEN');
      err.code = 'FORBIDDEN';
      throw err;
    }
    requireAuth();
    const pool = getPool();
    const rows = await listBitacoraCategoryNames(pool);
    return { ok: true, rows: rows || [] };
  } catch (e) {
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
});

ipcMain.handle('api:getBitacoraCompare', async function (e, payload) {
  try {
    if (!canSeeAdvancedComparatives()) {
      const err = new Error('FORBIDDEN');
      err.code = 'FORBIDDEN';
      throw err;
    }
    requireAuth();
    payload = payload || {};
    const pool = getPool();

    const userIds = Array.isArray(payload.userIds) ? payload.userIds : [];
    const date_from = payload.date_from || null;
    const date_to = payload.date_to || null;
    const statuses = Array.isArray(payload.statuses) ? payload.statuses : [];
    const bitNames = Array.isArray(payload.bitNames) ? payload.bitNames : [];

    const filtered = await filterUserIdsByRBAC(pool, userIds);

    const rows = await getBitacoraCompare(pool, filtered, date_from, date_to, statuses, bitNames);
    return { ok: true, rows: rows || [] };
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
});

ipcMain.handle('api:getEvaluacionesCompare', async function (e, payload) {
  try {
    if (!canSeeAdvancedComparatives()) {
      const err = new Error('FORBIDDEN');
      err.code = 'FORBIDDEN';
      throw err;
    }
    requireAuth();
    payload = payload || {};
    const pool = getPool();

    const userIds = Array.isArray(payload.userIds) ? payload.userIds : [];
    const date_from = payload.date_from || null;
    const date_to = payload.date_to || null;

    const filtered = await filterUserIdsByRBAC(pool, userIds);

    const rows = await getEvaluacionesCompare(pool, filtered, date_from, date_to);
    return { ok: true, rows: rows || [] };
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
});

// -----------------------------
// IPC: Export Compare PDF (HTML → printToPDF)
// Mejor formato: A4 LANDSCAPE, tabla wrap, encabezado repetido,
// sin amontonarse.
// -----------------------------
safeRemoveHandler('api:exportComparePdf');

ipcMain.handle('api:exportComparePdf', async function (event, payload) {
  let win = null;

  try {
    requireAuth();
    payload = payload || {};

    const title = String(payload.title || 'ICONET REPORTS');
    const subtitle = String(payload.subtitle || 'Reporte generado automáticamente');
    const chartBase64 = payload.chartBase64 ? String(payload.chartBase64) : '';

    const table = payload.table || {};
    const headers = Array.isArray(table.headers) ? table.headers.map(String) : [];
    const rows = Array.isArray(table.rows) ? table.rows : [];

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    // ---------
    // Column widths presets
    // ---------
    const colCount = headers.length;

    // Default: distribute evenly
    function evenPerc(n) {
      const p = Math.floor((100 / n) * 100) / 100;
      const arr = [];
      for (let i = 0; i < n; i++) arr.push(p);
      // Fix rounding on last col
      const sum = arr.reduce((a, b) => a + b, 0);
      arr[arr.length - 1] = Math.max(1, Math.round((100 - (sum - arr[arr.length - 1])) * 100) / 100);
      return arr;
    }

    // Heuristic for tickets table (6 cols) OR common main table (5-7 cols)
    function widthsTicketsLike(n) {
      // For 6 columns: Ticket, Asunto, Fecha creación, TTO, TTR, Min internos
      if (n === 6) return [8, 34, 26, 10, 10, 12];
      // For 5 columns: Ticket, Asunto, Fecha, TTR, TTO (example)
      if (n === 5) return [10, 40, 28, 11, 11];
      // Fallback
      return evenPerc(n);
    }

    // Evaluaciones (12 cols): Usuario, Periodo, Evaluaciones, Promedio + 8 materias
    function widthsEvaluaciones(n) {
      if (n === 12) {
        // 14 + 9 + 8 + 8 = 39; remaining 61 spread across 8 -> 7.625
        return [14, 9, 8, 8, 7.62, 7.62, 7.62, 7.62, 7.62, 7.62, 7.62, 7.62];
      }
      // If more/less, keep first 4 wider, rest equal
      if (n > 4) {
        const first = [16, 10, 8, 8]; // 42
        const restN = n - 4;
        const restW = (100 - 42) / restN;
        const arr = first.concat(Array.from({ length: restN }, () => Math.round(restW * 100) / 100));
        // fix rounding
        const sum = arr.reduce((a, b) => a + b, 0);
        arr[arr.length - 1] = Math.max(1, Math.round((100 - (sum - arr[arr.length - 1])) * 100) / 100);
        return arr;
      }
      return evenPerc(n);
    }

    // Decide widths
    let widths = evenPerc(Math.max(colCount, 1));

    // If looks like evaluaciones (many cols)
    if (colCount >= 10) widths = widthsEvaluaciones(colCount);
    // If looks like tickets (5-7 cols)
    else if (colCount >= 5 && colCount <= 7) widths = widthsTicketsLike(colCount);

    const colgroup = headers.length
      ? `<colgroup>${widths.map(w => `<col style="width:${w}%;"/>`).join('')}</colgroup>`
      : '';

    const tableHead = headers.map(h => `<th>${esc(h)}</th>`).join('');

    const tableBody = rows.map(function (r) {
      const cols = Array.isArray(r) ? r : [];
      return `<tr>${cols.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`;
    }).join('');

    const html = `
<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<style>
  @page { size: A4 landscape; margin: 14mm 12mm; }

  body {
    font-family: Arial, sans-serif;
    color: #0b1f3a;
    margin: 0;
  }

  .header {
    display: grid;
    grid-template-columns: 240px 1fr;
    align-items: center;
    column-gap: 14px;
    margin-bottom: 8px;
  }

  .brandBlock {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .brandText { line-height: 1.15; }
  .brandTitle { font-size: 14px; font-weight: 800; letter-spacing: .3px; }
  .brandSub { font-size: 11px; color: #5c6f86; margin-top: 2px; }

  .titleBlock { text-align: right; }
  .title { font-size: 20px; font-weight: 900; }
  .subtitle { font-size: 11px; color: #5c6f86; margin-top: 3px; }

  .rule { height: 2px; background: #d7e2f2; margin: 10px 0 12px; border-radius: 2px; }

  .section {
    border: 1px solid #d7e2f2;
    border-radius: 12px;
    padding: 10px 12px;
    margin: 10px 0;
    page-break-inside: avoid;
  }

  .sectionTitle {
    font-size: 12px;
    font-weight: 800;
    margin: 0 0 8px;
  }

  .chartWrap { page-break-inside: avoid; }
  .chartImg {
    width: 100%;
    max-height: 260px;
    object-fit: contain;
    display: block;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: ${colCount >= 10 ? '9px' : '10px'};
  }

  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }

  th {
    text-align: left;
    padding: 7px;
    background: #eef4fb;
    border-bottom: 1px solid #d7e2f2;
    font-weight: 800;
  }

  td {
    padding: 7px;
    border-bottom: 1px solid #edf2fa;
    vertical-align: top;
    overflow-wrap: anywhere;
    word-break: break-word;
    white-space: normal;
  }

  tbody tr:nth-child(even) td { background: #f8fbff; }

  .footer {
    margin-top: 8px;
    font-size: 10px;
    color: #5c6f86;
    text-align: right;
  }
</style>
</head>
<body>

  <div class="header">
    <div class="brandBlock">
      <!-- Si no tienes logo aquí, queda limpio igual -->
      <div class="brandText">
        <div class="brandTitle">ICONET REPORTS</div>
        <div class="brandSub">${esc(subtitle)}</div>
      </div>
    </div>

    <div class="titleBlock">
      <div class="title">${esc(title)}</div>
      <div class="subtitle">Exportación PDF</div>
    </div>
  </div>

  <div class="rule"></div>

  <div class="section chartWrap">
    <div class="sectionTitle">Gráfica</div>
    ${
      chartBase64
        ? `<img class="chartImg" src="data:image/png;base64,${chartBase64}" />`
        : `<div style="color:#5c6f86;font-size:11px;">Sin gráfica</div>`
    }
  </div>

  <div class="section">
    <div class="sectionTitle">Tabla</div>
    ${
      headers.length
        ? `
          <table class="cols-${headers.length}">
            ${colgroup}
            <thead><tr>${tableHead}</tr></thead>
            <tbody>${tableBody}</tbody>
          </table>
        `
        : `<div style="color:#5c6f86;font-size:11px;">Sin datos de tabla</div>`
    }
  </div>

  <div class="footer">ICONET REPORTS · Exportación PDF</div>

</body>
</html>`;

    // Ventana invisible para imprimir PDF
    win = new BrowserWindow({
      show: false,
      backgroundColor: '#ffffff',
      webPreferences: {
        sandbox: false,
        contextIsolation: true
      }
    });

    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      landscape: true,
      pageSize: 'A4',
      marginsType: 0
    });

    const save = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Guardar PDF',
      defaultPath: path.join(process.cwd(), 'reporte_comparativos.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });

    if (save.canceled || !save.filePath) {
      try { win.close(); } catch (_) {}
      return { ok: false, canceled: true };
    }

    const fs = require('fs');
    fs.writeFileSync(save.filePath, pdf);

    try { win.close(); } catch (_) {}

    return { ok: true, filePath: save.filePath };
  } catch (e) {
    try { if (win && !win.isDestroyed()) win.close(); } catch (_) {}
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
});