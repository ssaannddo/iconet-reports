const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');

function getUserDataDir() {
    if (app && typeof app.getPath === 'function') return app.getPath('userData');
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'iconet-reports');
}

function getEvaluationsFile() {
    return path.join(getUserDataDir(), 'iconet-reports-evaluaciones.json');
}

function loadEvaluations() {
    const file = getEvaluationsFile();
    if (!fs.existsSync(file)) return { version: 1, items: [] };
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return { version: 1, items: [] };
    }
}

function saveEvaluations(data) {
    const file = getEvaluationsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function upsertEvaluation({ username, score, date = null, notes = '' }) {
    const store = loadEvaluations();
    const u = String(username || '').trim();
    if (!u) throw new Error('username is required');
    const s = Number(score);
    if (!Number.isFinite(s) || s < 0 || s > 100) throw new Error('score must be 0..100');

    const now = new Date().toISOString();
    const d = date ? String(date) : now;

    const idx = store.items.findIndex(x => String(x.username).toLowerCase() === u.toLowerCase());
    const item = { username: u, score: s, date: d, notes: String(notes || ''), updatedAt: now };

    if (idx >= 0) store.items[idx] = {...store.items[idx], ...item };
    else store.items.push({...item, createdAt: now });

    saveEvaluations(store);
    return { ok: true, item };
}

function listEvaluations() {
    const store = loadEvaluations();
    return store.items || [];
}

module.exports = {
    getEvaluationsFile,
    loadEvaluations,
    saveEvaluations,
    upsertEvaluation,
    listEvaluations
};