// Shared test harness: starts the app from source on a throwaway profile and drives it over the Chrome DevTools Protocol.
// No dependencies beyond Electron itself (Node 22+ for the built-in WebSocket).
//   NETRUNNER_DEBUG_PORT  remote-debugging port (default 9441)
//   NETRUNNER_SHOT_DIR    if set, screenshots of the app window are written there
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +(process.env.NETRUNNER_DEBUG_PORT || 9441);
const SHOTS = process.env.NETRUNNER_SHOT_DIR || '';
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch() {
  // Refuse to attach to something that is already listening: it would not be our app.
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false);
  if (busy) throw new Error(`port ${PORT} is already in use; set NETRUNNER_DEBUG_PORT to a free port`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'netrunner-test-'));
  const electron = createRequire(import.meta.url)('electron');
  const child = spawn(electron, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: ROOT, stdio: 'ignore', env: { ...process.env, NETRUNNER_USER_DATA: profile },
  });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(200);
    const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json(), () => []);
    target = list.find(t => t.type === 'page' && t.url.startsWith('netrunner://'));
  }
  if (!target) { kill(child); throw new Error('the app window did not appear'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('cannot connect to the app')); });
  let id = 0; const waiting = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); const w = waiting.get(d.id); if (!w) return; waiting.delete(d.id); d.error ? w.rej(new Error(d.error.message)) : w.res(d.result); };
  const send = (method, params = {}) => new Promise((res, rej) => { waiting.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  const app = {
    send,
    /** Run an expression in the page and return its value. Page errors become test errors. */
    async ev(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\n  in: ' + expr.slice(0, 200));
      return r.result.value;
    },
    async size(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(150); },
    /** A real key press, as the keyboard would send it. */
    async key(key, opts = {}) {
      const vk = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8 }[key] || key.toUpperCase().charCodeAt(0);
      const base = { key, code: opts.code || (key.length === 1 ? (/\d/.test(key) ? 'Digit' + key : 'Key' + key.toUpperCase()) : key), windowsVirtualKeyCode: vk, modifiers: (opts.ctrl ? 2 : 0) | (opts.shift ? 8 : 0) };
      const text = key === 'Enter' ? '\r' : key.length === 1 && !opts.ctrl ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}), autoRepeat: !!opts.repeat });
      if (!opts.hold) await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(40);
    },
    /** A real mouse click on the centre of the first element matching the selector. */
    async click(sel, count = 1) {
      const p = await app.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      if (!p) throw new Error('nothing matches ' + sel);
      for (let n = 1; n <= count; n++) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: n });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: n });
      }
      await sleep(40);
    },
    async shot(name) {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    },
    /** Replace saved progress and reload the page. */
    async seed(state) {
      await app.ev(`localStorage.setItem('hermes-netrunner-v1',${JSON.stringify(JSON.stringify(state))})`);
      await send('Page.reload'); await sleep(600);
    },
    async reset() { await app.ev(`localStorage.clear()`); await send('Page.reload'); await sleep(600); },
    async close() { try { ws.close(); } catch {} kill(child); await sleep(400); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} },
  };
  // Wait until the game itself has booted (the window can exist a moment before the page does).
  for (let i = 0; i < 50; i++) { if (await app.ev(`typeof renderHome==='function'&&document.readyState==='complete'&&location.protocol==='netrunner:'`).catch(() => false)) break; await sleep(100); }
  return app;
}

// Stops only the process this test started (and its own children), by PID.
function kill(child) {
  if (child.exitCode !== null) return;
  try { if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill('SIGKILL'); } catch {}
}

/** Tiny assertion collector: every check is printed, and the run fails at the end if any check failed. */
export function checker() {
  let failed = 0, passed = 0;
  return {
    ok(cond, label, detail = '') { if (cond) { passed++; console.log('  ok   ' + label); } else { failed++; console.log('  FAIL ' + label + (detail ? '  -> ' + detail : '')); } },
    done(name) { console.log(`\n${name}: ${passed} passed, ${failed} failed`); return failed ? 1 : 0; },
  };
}

/** Page-side helpers shared by the tests. They answer the current question through the same buttons a learner uses. */
export const PAGE_HELPERS = `
window.T={
  answer(correct){const q=L.cur;
    if(q.t==='mc'){const j=correct?q.a:(q.a+1)%4;document.querySelector('.opts .opt[data-j="'+j+'"]').click()}
    if(q.t==='tf'){const j=(q.a===correct)?1:0;document.querySelector('.opts .opt[data-j="'+j+'"]').click()}
    if(q.t==='build'){const want=correct?q.ans:q.ans.slice().reverse();T.build(want)}
    if(q.t==='match'){q.p.forEach((p,j)=>{document.querySelector('.match [data-side="l"][data-j="'+j+'"]').click();document.querySelector('.match [data-side="r"][data-j="'+j+'"]').click()})}
    if(q.t!=='match')document.querySelector('#mainBtn').click()},
  build(tokens){tokens.forEach(w=>[...document.querySelectorAll('#bank .tok')].find(t=>t.textContent===w&&!t.classList.contains('used')).click())},
  first(unit,pred){openUnit(unit);const k=L.queue.findIndex(pred);if(k<0)throw new Error('no such question');L.queue.unshift(L.queue.splice(k,1)[0]);document.querySelector('#mainBtn').click();return L.cur.q},
  state(){return L?{stage:L.stage,hearts:L.hearts,mistakes:L.mistakes,done:L.done,total:L.total,type:L.cur&&L.cur.t,k:L.cur&&L.cur.k,left:L.queue.length}:null},
  verdict(){return document.querySelector('#verdict').textContent},
};true`;
