const fs = require('fs');
const path = require('path');

const REQUIRED_PACKAGES = [
  'call-bind-apply-helpers',
  'process-nextick-args',
  'util-deprecate',
  'readable-stream',
  'setimmediate',
  'safer-buffer'
];

function copyDirIfMissing(fromDir, toDir) {
  if (!fs.existsSync(fromDir) || fs.existsSync(toDir)) return;
  fs.mkdirSync(path.dirname(toDir), { recursive: true });
  fs.cpSync(fromDir, toDir, { recursive: true });
}

exports.default = async function afterPack(context) {
  const appNodeModules = path.join(context.appOutDir, 'resources', 'app', 'node_modules');
  const rootNodeModules = path.join(context.packager.projectDir, 'node_modules');

  for (const packageName of REQUIRED_PACKAGES) {
    const sourceDir = path.join(rootNodeModules, packageName);
    const targetDir = path.join(appNodeModules, packageName);
    copyDirIfMissing(sourceDir, targetDir);
  }
};
