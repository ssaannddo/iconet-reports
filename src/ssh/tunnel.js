// src/ssh/tunnel.js
const { spawn } = require('child_process');

let proc = null;

function buildArgs(cfg) {
  const localPort  = Number(cfg.localPort || 3307);
  const remoteHost = String(cfg.remoteHost || '127.0.0.1');
  const remotePort = Number(cfg.remotePort || 3306);

  return [
    '-i', cfg.keyPath,
    '-o', 'IdentitiesOnly=yes',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-N',
    '-L', `${localPort}:${remoteHost}:${remotePort}`,
    `${cfg.user}@${cfg.host}`
  ];
}

function startTunnel(cfg) {
  if (proc && !proc.killed) return { ok: true, alreadyRunning: true };

  if (!cfg || !cfg.host || !cfg.user || !cfg.keyPath) {
    return { ok: false, error: 'Config SSH incompleta (host/user/keyPath)' };
  }

  const args = buildArgs(cfg);

  proc = spawn('ssh', args, { windowsHide: true });

  proc.stdout.on('data', (d) => {
    // normalmente no imprime nada, pero lo dejamos por debug
    // console.log('[SSH]', d.toString());
  });

  proc.stderr.on('data', (d) => {
    // IMPORTANTE: si aquí aparece "Permission denied" o "Could not resolve hostname"
    // es porque la llave/usuario/host están mal, o falta known_hosts.
    // console.error('[SSH ERR]', d.toString());
  });

  proc.on('close', (code) => {
    // console.log('[SSH] closed', code);
    proc = null;
  });

  return { ok: true };
}

function stopTunnel() {
  if (!proc) return { ok: true, stopped: false };
  try {
    proc.kill();
    proc = null;
    return { ok: true, stopped: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

function isTunnelRunning() {
  return !!(proc && !proc.killed);
}

module.exports = { startTunnel, stopTunnel, isTunnelRunning };
