const path = require('path');
const { spawn } = require('child_process');

require('dotenv').config();

function getPythonBin() {
  const configured = String(process.env.PYTHON_BIN || '').trim();
  if (configured) return configured;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function buildPythonError(pyBin, err) {
  const code = err && err.code ? String(err.code) : '';

  if (code === 'ENOENT') {
    return new Error(
      'No se encontro Python para generar la grafica. ' +
      `Revisa PYTHON_BIN="${pyBin}" o instala Python con pandas y matplotlib.`
    );
  }

  if (code === 'EACCES') {
    return new Error(
      'Python existe pero no se pudo ejecutar por permisos. ' +
      `Revisa PYTHON_BIN="${pyBin}".`
    );
  }

  return new Error(
    'No se pudo iniciar Python. ' +
    ((err && err.message) ? err.message : 'Error desconocido')
  );
}

function runPythonChart(payload) {
  return new Promise((resolve, reject) => {
    const pyBin = getPythonBin();
    const scriptPath = path.join(__dirname, 'plot.py');
    const child = spawn(pyBin, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });

    let out = Buffer.alloc(0);
    let err = Buffer.alloc(0);
    let failedToSpawn = false;

    child.on('error', (spawnErr) => {
      failedToSpawn = true;
      reject(buildPythonError(pyBin, spawnErr));
    });

    child.stdout.on('data', (chunk) => {
      out = Buffer.concat([out, chunk]);
    });

    child.stderr.on('data', (chunk) => {
      err = Buffer.concat([err, chunk]);
    });

    child.on('close', (code) => {
      if (failedToSpawn) return;

      if (code !== 0) {
        const stderr = err.toString().trim();
        const hint = stderr.includes('No module named')
          ? ' Faltan dependencias de Python como pandas o matplotlib.'
          : '';
        reject(new Error(`Python exited with ${code}: ${stderr || 'sin salida de error'}.${hint}`));
        return;
      }

      try {
        resolve(JSON.parse(out.toString()));
      } catch (parseErr) {
        reject(new Error(`No se pudo leer la salida de Python: ${parseErr.message}`));
      }
    });

    child.stdin.write(JSON.stringify(payload || {}));
    child.stdin.end();
  });
}

module.exports = { runPythonChart };
