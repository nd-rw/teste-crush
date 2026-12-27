// Visual capture helper for Teste Crush (preview/ only; does not touch game source).
// Usage: node preview/capture.mjs
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/index.html';
const OUT = path.resolve('preview/screenshots');
await mkdir(OUT, { recursive: true });

export const VIEWPORTS = [
  { name: 'iphone15pro', label: 'iPhone 15 Pro', w: 393, h: 852, dsf: 2, mobile: true },
  { name: 'duo-folded-portrait', label: 'Duo folded · portrait', w: 466, h: 678, dsf: 2, mobile: true },
  { name: 'duo-folded-landscape', label: 'Duo folded · landscape', w: 678, h: 466, dsf: 2, mobile: true },
  { name: 'duo-unfolded-landscape', label: 'Duo unfolded · landscape', w: 890, h: 626, dsf: 2, mobile: true },
  { name: 'duo-unfolded-portrait', label: 'Duo unfolded · portrait', w: 626, h: 890, dsf: 2, mobile: true },
  { name: 'desktop-smoke', label: 'Desktop smoke', w: 1280, h: 800, dsf: 1, mobile: false },
];

// Deterministic seed-42 move sequence (validated against js/session.js):
// move 1: 360 pts (2-step cascade), move 2: +1350 pts (5-step cascade), move 3: +270 pts.
const MOVES = [
  [{ row: 2, col: 6 }, { row: 3, col: 6 }],
  [{ row: 5, col: 5 }, { row: 5, col: 6 }],
  [{ row: 6, col: 2 }, { row: 6, col: 3 }],
];

async function settle(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    const imgs = [...document.images];
    await Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => {}) : Promise.resolve())));
  });
  await page.waitForTimeout(250);
}

async function tapSwap(page, a, b, expectedMoves) {
  const tileA = page.locator(`#board .tile[data-row="${a.row}"][data-col="${a.col}"]`);
  const tileB = page.locator(`#board .tile[data-row="${b.row}"][data-col="${b.col}"]`);
  await tileA.click();
  await page.waitForTimeout(60);
  await tileB.click();
  await page.waitForFunction(
    (m) => {
      const s = window.__teste?.getState?.();
      return s && s.stats && s.stats.moves >= m && !s.busy;
    },
    expectedMoves,
    { timeout: 15000 },
  );
  await page.waitForTimeout(120);
}

async function layoutReport(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const de = document.documentElement;
    const overflow = [];
    const sels = [
      '#title-art', '.title-content', '.title-actions', '#play-button',
      '.game-shell', '.board-frame', '#board', '.hud', '.game-actions',
      '#pause-button', '#restart-button', '#how-button', '.side-legend', '.game-brand',
    ];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const outside = r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1;
      if (outside) overflow.push(`${sel} [${r.left.toFixed(0)},${r.top.toFixed(0)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}]`);
    }
    const board = document.querySelector('#board')?.getBoundingClientRect();
    const tile = document.querySelector('#board .tile')?.getBoundingClientRect();
    return {
      vw, vh,
      docScrollW: de.scrollWidth, docScrollH: de.scrollHeight,
      bodyScrollW: document.body.scrollWidth, bodyScrollH: document.body.scrollHeight,
      screen: de.dataset.screen,
      board: board ? [Math.round(board.left), Math.round(board.top), Math.round(board.width), Math.round(board.height)] : null,
      tile: tile ? [Math.round(tile.width), Math.round(tile.height)] : null,
      outsideViewport: overflow,
    };
  });
}

async function captureOne(browser, vp) {
  const context = await browser.newContext({
    viewport: { width: vp.w, height: vp.h },
    deviceScaleFactor: vp.dsf,
    hasTouch: vp.mobile,
    isMobile: vp.mobile,
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => errors.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));

  await page.goto(`${BASE}?seed=42&motion=off&debug=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__teste?.assetsReady === true, null, { timeout: 15000 });
  await settle(page);

  const titleShot = path.join(OUT, `title-${vp.name}.png`);
  await page.screenshot({ path: titleShot, fullPage: false });
  const titleLayout = await layoutReport(page);

  await page.locator('#play-button').click();
  await page.waitForFunction(
    () => {
      const s = window.__teste?.getState?.();
      return s && s.screen === 'game' && document.querySelectorAll('#board .tile').length === 64;
    },
    null,
    { timeout: 15000 },
  );
  await settle(page);

  let m = 0;
  for (const [a, b] of MOVES) {
    m += 1;
    await tapSwap(page, a, b, m);
  }
  await settle(page);
  const state = await page.evaluate(() => window.__teste.getState());
  const playShot = path.join(OUT, `play-${vp.name}.png`);
  await page.screenshot({ path: playShot, fullPage: false });
  const playLayout = await layoutReport(page);

  await context.close();
  return {
    vp,
    shots: { title: `screenshots/title-${vp.name}.png`, play: `screenshots/play-${vp.name}.png` },
    titleLayout,
    playLayout,
    stats: { score: state.stats.score, moves: state.stats.moves, best: state.stats.best, largestCascade: state.stats.largestCascade },
    errors,
  };
}

const browser = await chromium.launch({ headless: true });
const results = [];
for (const vp of VIEWPORTS) {
  const r = await captureOne(browser, vp);
  results.push(r);
  console.log(
    `[${vp.name}] ${vp.w}x${vp.h} score=${r.stats.score} moves=${r.stats.moves} best=${r.stats.best} cascade=${r.stats.largestCascade} ` +
      `doc=${r.playLayout.docScrollW}x${r.playLayout.docScrollH} ` +
      `tile=${r.playLayout.tile?.join('x')} board=${r.playLayout.board?.join(',')} ` +
      `errors=${r.errors.length} outside(title)=${JSON.stringify(r.titleLayout.outsideViewport)} outside(play)=${JSON.stringify(r.playLayout.outsideViewport)}`,
  );
  if (r.errors.length) console.log('   errors:', r.errors);
}
await browser.close();
