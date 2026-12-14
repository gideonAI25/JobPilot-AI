const fs = require('fs');
const path = require('path');
const Module = require('module');
const origRequire = Module.prototype.require;

// Stub Next.js 'server-only' marker when running standalone CLI / test scripts
Module.prototype.require = function (id) {
  if (id === 'server-only') {
    return {};
  }
  return origRequire.apply(this, arguments);
};

// Load .env into process.env without overriding explicitly supplied env vars
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}
