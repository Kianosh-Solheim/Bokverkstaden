'use strict';
// Enkel oppdatering frå GitHub Releases, utan Apple-signering.
// 1. Sjå etter siste versjon på GitHub.
// 2. Last ned zip-fila med appen.
// 3. Pakk ut, skriv eit lite skript som byter ut appen når ho er lukka, og start ho att.

const { app, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const REPO = 'Kianosh-Solheim/bokverkstaden';
const ASSET = process.arch === 'arm64' ? 'Bokverkstaden-arm64-mac.zip' : 'Bokverkstaden-x64-mac.zip';

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function latestRelease() {
  const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Bokverkstaden' }
  });
  if (!res.ok) throw new Error('Fekk ikkje kontakt med GitHub (' + res.status + ').');
  const rel = await res.json();
  const asset = (rel.assets || []).find((a) => a.name === ASSET);
  return {
    version: String(rel.tag_name || '').replace(/^v/, ''),
    notes: rel.body || '',
    url: asset ? asset.browser_download_url : null,
    size: asset ? asset.size : 0
  };
}

async function check() {
  const rel = await latestRelease();
  const current = app.getVersion();
  return { current, ...rel, available: !!rel.url && cmpVersion(rel.version, current) > 0 };
}

function appBundlePath() {
  // …/Bokverkstaden.app/Contents/MacOS/Bokverkstaden
  return path.resolve(path.dirname(app.getPath('exe')), '..', '..');
}

function canInstall() {
  if (!app.isPackaged || process.platform !== 'darwin') return { ok: false, reason: 'Oppdatering fungerer berre i den ferdige Mac-appen.' };
  const bundle = appBundlePath();
  if (bundle.includes('/AppTranslocation/')) return { ok: false, reason: 'Flytt Bokverkstaden til Programmer-mappa først.', move: true };
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
  } catch (e) {
    return { ok: false, reason: 'Bokverkstaden har ikkje løyve til å byte ut seg sjølv i ' + path.dirname(bundle) + '.' };
  }
  return { ok: true, bundle };
}

async function download(url, file, onProgress) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Bokverkstaden' } });
  if (!res.ok || !res.body) throw new Error('Nedlastinga feila (' + res.status + ').');
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(file);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    if (total) onProgress(Math.round((got / total) * 90));
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
}

function run(cmd, args) {
  return new Promise((resolve, reject) => execFile(cmd, args, (e, so, se) => (e ? reject(new Error(se || e.message)) : resolve(so))));
}

async function install(info, onProgress, beforeQuit) {
  const can = canInstall();
  if (!can.ok) throw new Error(can.reason);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bokverkstaden-oppdatering-'));
  const zip = path.join(work, 'app.zip');
  onProgress(1);
  await download(info.url, zip, onProgress);
  onProgress(92);
  const unpack = path.join(work, 'ny');
  fs.mkdirSync(unpack);
  await run('/usr/bin/ditto', ['-x', '-k', zip, unpack]);
  const newApp = fs.readdirSync(unpack).find((f) => f.endsWith('.app'));
  if (!newApp) throw new Error('Fann ikkje appen i nedlastinga.');
  const src = path.join(unpack, newApp);
  await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', src]).catch(() => {});
  onProgress(96);

  const target = can.bundle;
  const script = path.join(work, 'oppdater.sh');
  fs.writeFileSync(
    script,
    `#!/bin/bash
# Ventar til Bokverkstaden er lukka, byter ut appen og opnar ho att.
PID=${process.pid}
for i in $(seq 1 120); do kill -0 $PID 2>/dev/null || break; sleep 0.5; done
TARGET=${JSON.stringify(target)}
NEW=${JSON.stringify(src)}
OLD="$TARGET.gammal"
rm -rf "$OLD"
if mv "$TARGET" "$OLD" && /usr/bin/ditto "$NEW" "$TARGET"; then
  /usr/bin/xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null
  rm -rf "$OLD"
else
  rm -rf "$TARGET"; mv "$OLD" "$TARGET"
fi
open "$TARGET"
rm -rf ${JSON.stringify(work)}
`,
    { mode: 0o755 }
  );
  onProgress(100);
  await beforeQuit();
  const child = spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' });
  child.unref();
  app.exit(0);
}

module.exports = { check, install, canInstall, cmpVersion };
