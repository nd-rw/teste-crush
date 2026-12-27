// Records short gameplay preview videos for Teste Crush (preview/ only).
// Usage: node preview/record.mjs [portrait|landscape|both]
import { chromium } from '@playwright/test';
import { mkdir, rename, rm, readdir } from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/index.html';
const TMP = path.resolve('preview/.video-tmp');
const OUT = path.resolve('preview');
await rm(TMP, { recursive: true, force: true });
await mkdir(TMP, { recursive: true });

const PROFILES = {
  portrait: {
    name: 'portrait',
    out: path.join(OUT, 'teste-crush-preview.webm'),
    videoSize: { width: 392, height: 852 },
    viewport: { width: 393, height: 852 },
    dsf: 2,
    mobile: true,
  },
  landscape: {
    name: 'landscape',
    out: path.join(OUT, 'teste-crush-preview-landscape.webm'),
    videoSize: { width: 890, height: 626 },
    viewport: { width: 890, height: 626 },
    dsf: 2,
    mobile: true,
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const which = process.argv[2] || 'both';
const wanted = which === 'both' ? Object.values(PROFILES) : [PROFILES[which]];

async function waitIdle(page, minMoves, timeout = 25000) {
  await page.waitForFunction(
    (m) => {
      const s = window.__teste?.getState?.();
      return s && s.stats && !s.busy && s.stats.moves >= m;
    },
    minMoves,
    { timeout },
  );
}

async function tap(page, row, col) {
  const box = await page.locator(`#board .tile[data-row="${row}"][data-col="${col}"]`).boundingBox();
  if (!box) throw new Error(`tile ${row},${col} not found`);
  // Touch-like tap through the page (works for both mouse and touch handlers).
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

const browser = await chromium.launch({ headless: true });
const summary = [];

for (const prof of wanted) {
  const dir = path.join(TMP, prof.name);
  await mkdir(dir, { recursive: true });
  const context = await browser.newContext({
    viewport: prof.viewport,
    deviceScaleFactor: prof.dsf,
    hasTouch: prof.mobile,
    isMobile: prof.mobile,
    recordVideo: { dir, size: prof.videoSize },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  const t0 = Date.now();
  const log = (label) => console.log(`[${prof.name} +${((Date.now() - t0) / 1000).toFixed(2)}s] ${label}`);

  await page.goto(`${BASE}?seed=42&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__teste?.assetsReady === true, null, { timeout: 15000 });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await Promise.all([...document.images].map((img) => (img.decode ? img.decode().catch(() => {}) : null)));
  });
  log('title ready');
  await sleep(1500);

  await page.locator('#play-button').click();
  await page.waitForFunction(
    () => window.__teste?.getState?.().screen === 'game' && document.querySelectorAll('#board .tile').length === 64,
    null,
    { timeout: 15000 },
  );
  log('game screen');
  await sleep(650);

  // Move 1: (2,6) <-> (3,6) — 2-step cascade, +360.
  await tap(page, 2, 6);
  await sleep(320);
  await tap(page, 3, 6);
  log('move 1 tapped');
  await waitIdle(page, 1);
  await sleep(350);

  // Move 2: (5,5) <-> (5,6) — 5-step cascade, +1350.
  await tap(page, 5, 5);
  await sleep(320);
  await tap(page, 5, 6);
  log('move 2 tapped');
  await waitIdle(page, 2, 30000);
  log('move 2 settled');
  const state = await page.evaluate(() => window.__teste.getState());
  await sleep(1100);

  log('closing');
  await page.close();
  await context.close();
  const files = (await readdir(dir)).filter((f) => f.endsWith('.webm'));
  if (!files.length) throw new Error('no video produced for ' + prof.name);
  await rename(path.join(dir, files[0]), prof.out);
  summary.push({ profile: prof.name, out: prof.out, score: state.stats.score, moves: state.stats.moves, largestCascade: state.stats.largestCascade, errors });
  console.log(`[${prof.name}] saved ${prof.out} score=${state.stats.score} moves=${state.stats.moves} largestCascade=${state.stats.largestCascade} errors=${JSON.stringify(errors)}`);
}

await browser.close();
await rm(TMP, { recursive: true, force: true });
console.log(JSON.stringify(summary, null, 2));
