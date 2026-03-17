// src/auth/auth.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

function pbkdf2Hash(password, salt, iterations = 120000, keylen = 32, digest = 'sha256') {
    const dk = crypto.pbkdf2Sync(String(password || ''), String(salt || ''), iterations, keylen, digest);
    return dk.toString('hex');
}

function getUserDataDir() {
    // Electron main process
    if (app && typeof app.getPath === 'function') {
        return app.getPath('userData');
    }
    // Fallback (si algún día se ejecuta fuera de Electron)
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'iconet-reports');
}

function getUsersFile() {
    // Guardamos dentro del userData (estable y correcto para Electron)
    return path.join(getUserDataDir(), 'iconet-reports-users.json');
}

function ensureDirExists(filePath) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadUsers() {
    const file = getUsersFile();
    if (!fs.existsSync(file)) return { version: 1, users: [] };
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return { version: 1, users: [] };
    }
}

function saveUsers(data) {
    const file = getUsersFile();
    ensureDirExists(file);
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function createUser({ username, password, role = 'COORD' }) {
    const store = loadUsers();
    const u = String(username || '').trim();
    if (!u) throw new Error('username is required');

    const salt = crypto.randomBytes(16).toString('hex');
    const iterations = 120000;
    const hash = pbkdf2Hash(password, salt, iterations);

    const now = new Date().toISOString();
    const existing = store.users.find((x) => String(x.username || '').toLowerCase() === u.toLowerCase());

    if (existing) {
        existing.username = u;
        existing.role = role;
        existing.salt = salt;
        existing.iterations = iterations;
        existing.hash = hash;
        existing.updatedAt = now;
    } else {
        store.users.push({
            username: u,
            role,
            salt,
            iterations,
            hash,
            createdAt: now,
            updatedAt: now,
        });
    }

    saveUsers(store);
    return { username: u, role };
}

function verifyUser({ username, password }) {
    const store = loadUsers();
    const u = String(username || '').toLowerCase();

    const user = store.users.find((x) => String(x.username || '').toLowerCase() === u);
    if (!user) return { ok: false };

    const calc = pbkdf2Hash(password, user.salt, user.iterations || 120000);
    if (calc !== user.hash) return { ok: false };

    return { ok: true, user: { username: user.username, role: user.role } };
}

/**
 * Compat total:
 * - verifyLogin(username, password)
 * - verifyLogin({ username, password })
 */
function verifyLogin(usernameOrObj, passwordMaybe) {
    // Caso: verifyLogin("admin","pass")
    if (typeof usernameOrObj === 'string') {
        return verifyUser({ username: usernameOrObj, password: passwordMaybe });
    }

    // Caso: verifyLogin({username,password})
    const { username, password } = usernameOrObj || {};
    return verifyUser({ username, password });
}

module.exports = {
    getUsersFile,
    loadUsers,
    createUser,
    verifyUser,
    verifyLogin,
};