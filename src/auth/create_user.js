/**
 * Create/Update a local login user.
 *
 * Run with Electron so app.getPath('userData') works:
 *   npm run create-user -- --username coord1 --role COORD --password "StrongPass"
 */

const { app } = require('electron');
app.setName('iconet-reports'); // DEBE ser el mismo nombre siempre

const { createUser, getUsersFile } = require('./auth');
const crypto = require('crypto');


function getArg(name) {
    const key = `--${name}`;
    const idx = process.argv.indexOf(key);
    if (idx === -1) return null;
    const val = process.argv[idx + 1];
    if (!val || val.startsWith('--')) return null;
    return val;
}

(async() => {
    const username = (getArg('username') || '').trim();
    const role = (getArg('role') || 'COORD').trim().toUpperCase();
    const password = getArg('password');

    if (!username) {
        console.error('ERROR: missing --username');
        process.exit(1);
    }
    if (!password || password.length < 8) {
        console.error('ERROR: missing/weak --password (min 8 chars)');
        process.exit(1);
    }

    await app.whenReady();
    const info = createUser({ username, password, role }, app);

    console.log('OK: user created/updated');
    console.log('username:', info.username);
    console.log('role:', info.role);
    console.log('store:', getUsersFile(app));

    setTimeout(() => app.quit(), 50);
})().catch((err) => {
    console.error('ERROR:', err && err.message ? err.message : err);
    process.exit(1);
});