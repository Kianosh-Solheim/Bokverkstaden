'use strict';
// Skjermbilete av grensesnittet (for utvikling). Køyr:
//   HOME=/tmp/bv-home xvfb-run -s "-screen 0 1440x1000x24" npx electron test/shoot.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, '..', 'dist', 'shots');
fs.mkdirSync(out, { recursive: true });

app.on('browser-window-created', (e, win) => {
  win.setSize(1440, 1000);
  win.webContents.on('console-message', (ev, level, message) => console.log('RENDERER:', (ev && ev.message) || message));
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const js = (code) => win.webContents.executeJavaScript(code, true);
    const shot = async (name) => {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
    };
    try {
      await wait(1500);
      await shot('1-bibliotek');
      await js(`document.querySelector('.bookcard').click()`);
      await wait(1500);
      await shot('2-skriv');
      await js(`[...document.querySelectorAll('.step')][1].click()`);
      await wait(1500);
      await shot('3-omboka');
      await js(`[...document.querySelectorAll('.btn')].find(b => b.textContent.includes('Endre lista')).click()`);
      await wait(1500);
      await shot('3b-lista');
      await js(`document.querySelector('.veil').remove()`);
      await js(`[...document.querySelectorAll('.step')][2].click()`);
      await wait(5000);
      await shot('4-utforming');
      await js(`[...document.querySelectorAll('.step')][3].click()`);
      await wait(4000);
      await shot('5-omslag');
      await js(`[...document.querySelectorAll('.step')][4].click()`);
      await wait(5000);
      await shot('6-lagbok');
      await js(`document.querySelector('.btn.huge').click()`);
      await wait(8000);
      await shot('7-ferdig');
    } catch (err) {
      console.error(err);
    }
    app.exit(0);
  });
});

require('../electron/main.js');
