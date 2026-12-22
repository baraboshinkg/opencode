// CDP verification driver template (skill: browser-cdp-verification).
//
// Usage:
//   1. Copy to <folder>/verify-<task>.mjs, <folder> being the test scratch folder within the current task directory
//   2. Edit only CONFIG and checks() below.
//   3. Run from the project root:  node <folder>/verify-<task>.mjs
//   4. Report the REPORT and CLEANUP lines and this copy's path; keep the copy
//      when it computed a reported value (the parent keeps it with the task's
//      evidence), delete it otherwise.
//
// Everything below the "LIFECYCLE" line is the tested lifecycle: dev server ->
// headless Chrome (profile inside the test scratch folder) -> CDP -> checks -> cleanup of
// the driver's own processes only. Change it only for a concrete reason and say
// so in the report.

import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

// ============================== CONFIG ======================================

// Take the values from the actual task, BUILD guide and source.
const CONFIG = {
  devCommand: '', // exact authorized command
  devPort: null, // port from the project instructions
  appPath: '/',
  cdpPort: 9223,
  // Replace with the readiness predicate established from actual application source. Must return a primitive.
  readyExpr: '',
  readyTimeoutMs: 60000,
  deadlineMs: 150000, // whole run, including cleanup margin
  profileName: 'verify', // Chrome profile dir name inside the test scratch folder
  windowSize: '1920,1080', // Chrome window 'width,height'; use the dimensions required by the task
  extraChromeArgs: [], // e.g. '--force-device-scale-factor=2'
};

// ============================== CHECKS ======================================
// One entry per acceptance condition from the parent. For each condition:
// baseline -> action -> after, compact primitive evidence, exact status.
// ctx: { evalJs, waitFor, sampleRaf, screenshot, send, sleep, log, baseUrl }; screenshot(file?, clip?) — clip
// {x, y, width, height} in CSS pixels makes a crop Chrome encodes.
// Return: [{ name, status: 'PASS' | 'FAIL' | 'BLOCKED', evidence: {...} }]

async function checks(ctx) {
  return [{ name: 'Configure the task criteria in checks()', status: 'BLOCKED', evidence: {} }];

  // Pattern for a counter/effect condition:
  // const before = await ctx.evalJs('window.appProbe.counter()');
  // await ctx.evalJs('window.appProbe.doAction()');
  // const ok = await ctx.waitFor('window.appProbe.counter() > ' + before, { timeoutMs: 5000 });
  // const after = await ctx.evalJs('window.appProbe.counter()');
  // return [{ name: 'action increments counter', status: ok ? 'PASS' : 'FAIL',
  //           evidence: { before, after, delta: after - before } }];
}

// ============================== LIFECYCLE ===================================

const DEADLINE = Date.now() + CONFIG.deadlineMs;
if (!CONFIG.devCommand || !Number.isInteger(CONFIG.devPort) ||
    CONFIG.devPort < 1 || CONFIG.devPort > 65535 || !CONFIG.readyExpr ||
    !Number.isInteger(CONFIG.cdpPort) || CONFIG.cdpPort < 1 || CONFIG.cdpPort > 65535 ||
    CONFIG.cdpPort === CONFIG.devPort) {
  throw new Error('Set the approved dev command, readiness predicate and two distinct ports before running.');
}
const projectRoot = fs.realpathSync(process.cwd());

// The driver is copied to an owned test run directory inside the current project.
const runRoot = fs.realpathSync(path.dirname(fileURLToPath(import.meta.url)));
const relativeRun = path.relative(projectRoot, runRoot);
if (!relativeRun || relativeRun === '..' || relativeRun.startsWith('..' + path.sep) || path.isAbsolute(relativeRun)) {
  throw new Error('Copy the driver into a separate test scratch directory in the project.');
}
function runDirectory(leaf) {
  const dir = path.join(runRoot, leaf);
  fs.mkdirSync(dir, { recursive: true });
  const resolved = fs.realpathSync(dir);
  if (path.relative(dir, resolved) !== '') throw new Error('Test directory is redirected: ' + dir);
  return resolved;
}
const profileRoot = runDirectory('tmp');
const evidenceRoot = runDirectory('evidence');
if (typeof CONFIG.profileName !== 'string' || /[\\/]/.test(CONFIG.profileName)) throw new Error('Invalid Chrome profile name');
const PROFILE = path.join(profileRoot, `opencode-${CONFIG.profileName}-chrome`);
let profileIdentity;
const HOSTS = ['localhost', '127.0.0.1', '[::1]']; // Vite may bind localhost to ::1 only

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const timeLeft = () => DEADLINE - Date.now();

let dev = null;
let chrome = null;
let ws = null;
let stopping = false;
let devError;
let chromeError;
let rejectHandshake;
const devTail = [];
const consoleErrors = [];

function httpGet(url, ms = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: ms }, (res) => {
      let body = '';
      res.on('data', (c) => {
        body += c;
        if (body.length > 262144) req.destroy();
      });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function probeDev(requireApp = true) {
  for (const h of HOSTS) {
    const r = await httpGet(`http://${h}:${CONFIG.devPort}${CONFIG.appPath}`);
    if (r && (!requireApp || r.status === 200)) return `http://${h}:${CONFIG.devPort}`;
  }
  return null;
}

function findChrome() {
  const cands = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  return cands.find((p) => p && fs.existsSync(p)) || null;
}

function killTree(child) {
  if (!Number.isInteger(child?.pid) || child.exitCode !== null || child.signalCode != null) return;
  if (process.platform === 'win32') {
    // Only the Windows process tree owned by this driver.
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// ---- CDP client -------------------------------------------------------------

let cdpId = 0;
const pending = new Map();

function rejectPending(error) {
  rejectHandshake?.(error);
  for (const { timer, reject } of pending.values()) {
    clearTimeout(timer);
    reject(error);
  }
  pending.clear();
}

function failBrowser(message) {
  chromeError ??= message;
  rejectPending(new Error(chromeError));
}

function assertBrowserRunning() {
  if (chromeError) throw new Error(chromeError);
  if (stopping) throw new Error('Проверка CDP остановлена.');
  if (!chrome || chrome.exitCode !== null || chrome.signalCode != null) {
    throw new Error('Браузер завершился до окончания проверки CDP.');
  }
}

function send(method, params = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    assertBrowserRunning();
    const id = ++cdpId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`cdp timeout: ${method}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      failBrowser('Не удалось передать команду CDP ' + method + ': ' + (error?.message ?? error));
    }
  });
}

async function evalJs(expression, { awaitPromise = true } = {}) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(String(d.exception?.description || d.text || 'eval error').slice(0, 300));
  }
  return r.result?.value;
}

async function waitFor(expr, { timeoutMs = 10000, intervalMs = 200 } = {}) {
  const end = Math.min(Date.now() + timeoutMs, DEADLINE - 5000);
  while (Date.now() < end) {
    try {
      if (await evalJs(expr)) return true;
    } catch {
      assertBrowserRunning();
      /* page not ready yet */
    }
    await sleep(intervalMs);
  }
  return false;
}

async function sampleRaf(ms = 1000) {
  return evalJs(
    `new Promise((res) => { let n = 0; const t0 = performance.now();
       const f = (t) => { n++; if (t - t0 < ${ms}) requestAnimationFrame(f);
         else res(Math.round((n * 1000 / (t - t0)) * 10) / 10); };
       requestAnimationFrame(f); })`,
  );
}

// clip {x, y, width, height} in the page's CSS pixels (scale 1 unless given): Chrome encodes the crop itself, so it
// opens like any screenshot.
async function screenshot(file, clip) {
  const params = { format: 'png' };
  if (clip) params.clip = { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: clip.scale ?? 1 };
  const r = await send('Page.captureScreenshot', params);
  assertBrowserRunning();
  const buf = Buffer.from(r.data, 'base64');
  if (file) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\.png$/i.test(file)) {
      throw new Error('Use a new PNG filename without directories in the evidence directory.');
    }
    fs.writeFileSync(path.join(evidenceRoot, file), buf, { flag: 'wx' });
  }
  return buf.length; // report bytes; describe content only after decoding it
}

async function connectPage(baseUrl) {
  for (let i = 0; i < 30 && timeLeft() > 10000 && !stopping && !chromeError && chrome?.exitCode === null; i++) {
    const r = await httpGet(`http://127.0.0.1:${CONFIG.cdpPort}/json/list`);
    if (r && r.status === 200) {
      try {
        const t = JSON.parse(r.body).find(
          (x) => x.type === 'page' && String(x.url).startsWith(baseUrl),
        );
        if (t) {
          ws = new globalThis.WebSocket(t.webSocketDebuggerUrl);
          try {
            await new Promise((res, rej) => {
              rejectHandshake = rej;
              ws.onopen = res;
              ws.onerror = () => rej(new Error('websocket error'));
              ws.onclose = () => rej(new Error('websocket closed'));
            });
          } finally {
            rejectHandshake = undefined;
          }
          assertBrowserRunning();
          ws.onerror = () => failBrowser('Соединение CDP сообщило об ошибке.');
          ws.onclose = () => {
            if (!stopping) failBrowser('Соединение CDP закрыто до окончания проверки.');
          };
          ws.onmessage = (ev) => {
            if (stopping || chromeError) return;
            const m = JSON.parse(ev.data);
            if (m.id && pending.has(m.id)) {
              const p = pending.get(m.id);
              clearTimeout(p.timer);
              pending.delete(m.id);
              if (m.error) p.reject(new Error(m.error.message));
              else p.resolve(m.result || {});
            } else if (m.method === 'Runtime.exceptionThrown') {
              consoleErrors.push(String(m.params?.exceptionDetails?.exception?.description || '').slice(0, 160));
            } else if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
              consoleErrors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 160));
            }
          };
          return true;
        }
      } catch {
        if (stopping || chromeError) return false;
        /* retry */
      }
    }
    await sleep(500);
  }
  return false;
}

async function cdpPortOccupied(report) {
  const endpoint = `http://127.0.0.1:${CONFIG.cdpPort}/json/version`;
  if ((await httpGet(endpoint, 1000)) === null) return false;
  report.blocked = `debug port ${CONFIG.cdpPort} already serves HTTP — choose a different cdpPort`;
  return true;
}

async function main() {
  const report = { node: process.version, conditions: [], notes: [] };
  if (typeof globalThis.WebSocket !== 'function') {
    report.blocked = 'no global WebSocket in this Node version (need >= 22)';
    return report;
  }

  // Port must be free: a foreign server would be tested instead of ours.
  if (await probeDev(false)) {
    report.blocked = `port ${CONFIG.devPort} already serves HTTP — not started by this driver; stop it or ask the parent`;
    return report;
  }

  if (await cdpPortOccupied(report) || stopping) return report;
  dev = spawn(process.platform === 'win32' ? 'pwsh' : 'sh',
    process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', CONFIG.devCommand] : ['-c', CONFIG.devCommand],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  dev.on('error', (error) => { devError = error.message; });
  const tail = (d) => {
    for (const line of String(d).split(/\r?\n/)) if (line.trim()) devTail.push(line.trim().slice(0, 200));
    while (devTail.length > 15) devTail.shift();
  };
  dev.stdout.on('data', tail);
  dev.stderr.on('data', tail);

  let baseUrl = null;
  for (let i = 0; i < 60 && !baseUrl && timeLeft() > 20000; i++) {
    if (stopping || devError || dev.exitCode !== null) break;
    baseUrl = await probeDev();
    if (!baseUrl) await sleep(500);
  }
  if (!baseUrl) {
    report.blocked = devError ?? `dev server not reachable on port ${CONFIG.devPort}`;
    report.devTail = devTail;
    return report;
  }
  report.baseUrl = baseUrl;

  const exe = findChrome();
  if (!exe) {
    report.blocked = 'no Chrome/Edge executable found (set CHROME_PATH)';
    return report;
  }
  if (await cdpPortOccupied(report) || stopping) return report;
  try {
    fs.mkdirSync(PROFILE);
    profileIdentity = fs.lstatSync(PROFILE);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    report.blocked = 'Chrome profile already exists; choose a different profileName';
    return report;
  }
  chrome = spawn(exe, [
    '--headless=new',
    `--remote-debugging-port=${CONFIG.cdpPort}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--enable-unsafe-swiftshader',
    `--window-size=${CONFIG.windowSize}`,
    ...CONFIG.extraChromeArgs,
    baseUrl + CONFIG.appPath,
  ], { stdio: 'ignore', detached: process.platform !== 'win32' });

  chrome.on('error', (error) => failBrowser('Ошибка запуска браузера для CDP: ' + error.message));
  chrome.once('exit', (code, signal) => {
    if (!stopping) failBrowser('Браузер завершился до окончания проверки CDP. ' +
      (signal ? 'Сигнал: ' + signal + '.' : 'Код выхода: ' + code + '.'));
  });

  if (!(await connectPage(baseUrl))) {
    report.blocked = chromeError ?? 'CDP page target not found';
    return report;
  }
  await send('Runtime.enable');
  await send('Page.enable');

  const ready = await waitFor(CONFIG.readyExpr, { timeoutMs: CONFIG.readyTimeoutMs, intervalMs: 250 });
  if (!ready) {
    report.blocked = 'readiness predicate never became true';
    report.consoleErrors = consoleErrors.slice(0, 5);
    return report;
  }

  report.rafFps = await sampleRaf(1000);
  if (report.rafFps < 20) {
    report.notes.push(`requestAnimationFrame throttled (${report.rafFps} fps): timing/animation evidence is not interpretable`);
  }

  report.conditions = await checks({ evalJs, waitFor, sampleRaf, screenshot, send, sleep, log, baseUrl });
  assertBrowserRunning();
  report.consoleErrorCount = consoleErrors.length;
  report.consoleErrors = consoleErrors.slice(0, 5);
  return report;
}

let report = null;
let deadlineTimer;
try {
  const expiry = new Promise((resolve) => {
    deadlineTimer = setTimeout(() => {
      stopping = true;
      resolve({ blocked: 'driver deadline reached', devTail });
    }, Math.max(1000, CONFIG.deadlineMs - 15000));
  });
  report = await Promise.race([main(), expiry]);
} catch (e) {
  report = { error: String(e?.stack || e).slice(0, 500), devTail };
} finally {
  stopping = true;
  clearTimeout(deadlineTimer);
  rejectPending(new Error('Проверка CDP остановлена.'));
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  killTree(chrome);
  killTree(dev);
  await sleep(1500);
  const devPortClosed = dev?.pid ? (await probeDev(false)) === null : null;
  const cdpClosed = chrome?.pid
    ? (await httpGet(`http://127.0.0.1:${CONFIG.cdpPort}/json/version`, 1000)) === null : null;
  let profileRemoved = profileIdentity ? false : null;
  try {
    const currentProfile = fs.lstatSync(PROFILE, { throwIfNoEntry: false });
    if (profileIdentity && currentProfile?.isDirectory() &&
        currentProfile.dev === profileIdentity.dev && currentProfile.ino === profileIdentity.ino &&
        fs.realpathSync(PROFILE) === PROFILE) {
      fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
    if (profileIdentity) profileRemoved = fs.lstatSync(PROFILE, { throwIfNoEntry: false }) === undefined;
  } catch {
    /* reported below */
  }
  const records = 'REPORT ' + JSON.stringify(report) + '\n' +
    'CLEANUP ' + JSON.stringify({ devPortClosed, cdpClosed, profileRemoved, profile: PROFILE }) + '\n';
  await new Promise((resolve) => process.stdout.write(records, resolve));
  const passed = !report?.blocked && !report?.error && Array.isArray(report?.conditions) &&
    report.conditions.length > 0 && report.conditions.every((condition) => condition?.status === 'PASS');
  const cleaned = devPortClosed !== false && cdpClosed !== false && profileRemoved !== false;
  process.exit(passed && cleaned ? 0 : 1);
}
