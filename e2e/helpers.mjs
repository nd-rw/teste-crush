import { expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSpecial, tileColor } from '../js/specials.js';

export const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SCREENSHOTS_DIR = path.join(E2E_DIR, 'screenshots');
export const BASE_URL = process.env.TESTE_BASE_URL || 'http://127.0.0.1:4173';
export const ALLOWED_ORIGIN = new URL(BASE_URL).origin;

export const SPRITE_PATHS = Object.freeze([
  'sprites/tile-0-0_256.png',
  'sprites/tile-0-1_256.png',
  'sprites/tile-0-2_256.png',
  'sprites/tile-1-0_256.png',
  'sprites/tile-1-1_256.png',
  'sprites/tile-1-2_256.png',
]);

export const SEED = 42;

/** Attach console/pageerror/network trackers. Call before page.goto(). */
export function trackIssues(page) {
  const issues = {
    consoleErrors: [],
    pageErrors: [],
    badResponses: [],
    failedRequests: [],
    externalRequests: [],
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    issues.pageErrors.push(err?.stack || err?.message || String(err));
  });
  page.on('response', (res) => {
    if (res.status() >= 400) issues.badResponses.push(`${res.status()} ${res.url()}`);
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure();
    const errorText = failure?.errorText || 'failed';
    // Navigation/reload aborts are normal test behaviour, not app errors.
    if (/ERR_ABORTED/i.test(errorText)) return;
    issues.failedRequests.push(`${req.url()} (${errorText})`);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (!/^https?:/i.test(url)) return;
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      return;
    }
    if (origin !== ALLOWED_ORIGIN) issues.externalRequests.push(url);
  });

  return issues;
}

export function expectClean(issues) {
  expect(issues.consoleErrors, 'console errors').toEqual([]);
  expect(issues.pageErrors, 'page errors').toEqual([]);
  expect(issues.badResponses, 'HTTP >= 400 responses').toEqual([]);
  expect(issues.failedRequests, 'failed network requests').toEqual([]);
  expect(issues.externalRequests, 'external (non-local) requests').toEqual([]);
}

/**
 * Linux WebKit in this environment lacks GStreamer's autoaudiosink and crashes
 * as soon as a media element loads/starts. Replace `window.Audio` in WebKit
 * tests with a tiny event-emitting DOM span that carries the same src/play
 * contract, so title-voice wiring can be tested without touching GStreamer.
 * Chromium's desktop-smoke project still uses the real HTMLAudioElement.
 */
export async function installTestAudioShim(page, browserName) {
  if (browserName !== 'webkit') return;
  await page.addInitScript(() => {
    if (window.__testeAudioShim) return;
    window.__testeAudioShim = true;
    function FakeAudio() {
      const el = document.createElement('span');
      el.style.display = 'none';
      let paused = true;
      let time = 0;
      Object.defineProperty(el, 'src', {
        get: () => el.getAttribute('src') || '',
        set: (value) => el.setAttribute('src', String(value)),
      });
      Object.defineProperty(el, 'preload', {
        get: () => el.getAttribute('preload') || 'none',
        set: (value) => el.setAttribute('preload', String(value)),
      });
      Object.defineProperty(el, 'paused', { get: () => paused });
      Object.defineProperty(el, 'ended', { get: () => false });
      Object.defineProperty(el, 'currentTime', {
        get: () => time,
        set: (value) => { time = Number(value) || 0; },
      });
      Object.defineProperty(el, 'duration', { get: () => 0.719 });
      el.play = function playShim() {
        paused = false;
        setTimeout(() => {
          if (paused) return;
          time = 0.2;
          el.dispatchEvent(new Event('play'));
          el.dispatchEvent(new Event('playing'));
        }, 0);
        return Promise.resolve();
      };
      el.pause = function pauseShim() {
        paused = true;
        el.dispatchEvent(new Event('pause'));
      };
      el.load = function loadShim() {};
      return el;
    }
    window.Audio = FakeAudio;
  });
}

export function gameUrl({ seed = SEED, motion = 'off', debug = true, fixture, board, combo4 = false } = {}) {
  const params = new URLSearchParams();
  if (seed !== null && seed !== undefined) params.set('seed', String(seed));
  if (motion) params.set('motion', motion);
  if (debug) params.set('debug', '1');
  if (fixture) params.set('fixture', fixture);
  if (board) params.set('board', board);
  if (combo4) params.set('combo4', '1');
  return `/?${params.toString()}`;
}

export async function waitForAssetsReady(page) {
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.assets === 'ready' &&
      (!window.__teste || window.__teste.getState().assetsReady === true),
    undefined,
    { timeout: 15_000 },
  );
}

export async function getState(page) {
  return page.evaluate(() => window.__teste.getState());
}

export async function waitForIdle(page) {
  await page.waitForFunction(() => {
    const s = window.__teste.getState();
    return s.screen === 'game' && !s.busy;
  });
}

export async function waitForMove(page, expectedMoveId) {
  await page.waitForFunction(
    (id) => {
      const s = window.__teste.getState();
      return (
        s.lastMove &&
        (id === undefined ? true : s.lastMove.id === id) &&
        s.lastMove.finished === true &&
        s.busy === false
      );
    },
    expectedMoveId,
  );
  return getState(page);
}

/**
 * Open the app on the title screen, wait for all art, click Play and wait for
 * the 64-tile board. By default uses ?seed=42&motion=off&debug=1.
 */
export async function openGame(
  page,
  { seed = SEED, motion = 'off', debug = true, fixture, board, combo4 = false, waitIdle = true } = {},
) {
  await page.goto(gameUrl({ seed, motion, debug, fixture, board, combo4 }));
  await waitForAssetsReady(page);
  if (debug) {
    await page.waitForFunction(() => window.__teste.getState().screen === 'title');
  }
  await expect(page.locator('#play-button')).toBeVisible();
  await page.locator('#play-button').click();
  await expect(page.locator('#game-screen')).toBeVisible();
  await expect(page.locator('#board .tile')).toHaveCount(64);
  if (debug) {
    await page.waitForFunction(() => window.__teste.getState().screen === 'game');
    if (waitIdle) await waitForIdle(page);
  }
}

export function tileLocator(page, coord) {
  return page.locator(
    `#board .tile[data-row="${coord.row}"][data-col="${coord.col}"]`,
  );
}

/** Tap (touch projects) or click (desktop) a board tile like a player. */
export async function tapTile(page, coord, hasTouch) {
  const locator = tileLocator(page, coord);
  if (hasTouch) {
    await locator.tap();
  } else {
    await locator.click();
  }
}

export function pairKey(a, b) {
  const ia = a.row * 8 + a.col;
  const ib = b.row * 8 + b.col;
  return ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
}

function isPlainCell(state, coord) {
  const value = state.board?.[coord?.row]?.[coord?.col];
  return Number.isInteger(value) && value >= 0 && value <= 5;
}

/**
 * Tap-select + tap-adjacent requires BOTH endpoint tiles to be plain: tapping
 * any special tile directly activates it instead of selecting/swapping.
 */
export function findLegalTapSwap(state) {
  const move = state.legalMoves.find(
    (m) => isPlainCell(state, m.a) && isPlainCell(state, m.b),
  );
  if (!move) throw new Error('Expected at least one legal plain tap-swap move');
  return { a: move.a, b: move.b };
}

/** Find an adjacent orthogonal pair that is NOT a legal match-producing swap. */
export function findInvalidAdjacentSwap(state) {
  const legal = new Set(state.legalMoves.map((m) => pairKey(m.a, m.b)));
  const rows = state.board.length;
  const cols = state.board[0].length;
  // Prefer a horizontal pair near the top of the board.
  for (const [dr, dc] of [
    [0, 1],
    [1, 0],
  ]) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const a = { row, col };
        const b = { row: row + dr, col: col + dc };
        if (b.row >= rows || b.col >= cols) continue;
        const va = state.board?.[a.row]?.[a.col];
        const vb = state.board?.[b.row]?.[b.col];
        if (isSpecial(va) || isSpecial(vb)) continue;
        if (!legal.has(pairKey(a, b))) return { a, b };
      }
    }
  }
  throw new Error('Could not find an invalid adjacent swap on this board');
}

/** Perform a valid move via tap-select → tap-adjacent. Returns states. */
export async function playValidTapMove(page, hasTouch) {
  const before = await getState(page);
  const { a, b } = findLegalTapSwap(before);
  const nextId = before.moveId + 1;

  await tapTile(page, a, hasTouch);
  await expect(tileLocator(page, a)).toHaveClass(/is-selected/);
  await tapTile(page, b, hasTouch);

  const after = await waitForMove(page, nextId);
  return { before, after, a, b };
}

/** Drag from the centre of tile a to the centre of tile b with pointer events. */
export async function dragSwap(page, a, b) {
  const boxA = await tileLocator(page, a).boundingBox();
  const boxB = await tileLocator(page, b).boundingBox();
  if (!boxA || !boxB) throw new Error('Missing tile bounding boxes for drag');
  const from = { x: boxA.x + boxA.width / 2, y: boxA.y + boxA.height / 2 };
  const to = { x: boxB.x + boxB.width / 2, y: boxB.y + boxB.height / 2 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

export async function readBoardDom(page) {
  return page.evaluate(() => {
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (const el of document.querySelectorAll('#board .tile[data-row][data-col]')) {
      const r = Number(el.dataset.row);
      const c = Number(el.dataset.col);
      const v = el.dataset.value;
      board[r][c] = v === '' || v === undefined ? null : Number(v);
    }
    return board;
  });
}

export async function decodeSprites(page) {
  return page.evaluate(async (paths) => {
    const results = [];
    for (const src of paths) {
      const img = new Image();
      img.decoding = 'async';
      const loaded = new Promise((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
      });
      img.src = src;
      const ok = img.complete && img.naturalWidth > 0 ? true : await loaded;
      let decoded = false;
      if (ok) {
        try {
          if (typeof img.decode === 'function') {
            await img.decode();
            decoded = true;
          } else {
            decoded = true;
          }
        } catch {
          decoded = false;
        }
      }
      results.push({ src, ok, decoded, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
    }
    return results;
  }, SPRITE_PATHS);
}

export async function waitForBoardImagesDecoded(page) {
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('#board .tile img')];
    return imgs.length === 64 && imgs.every((img) => img.complete && img.naturalWidth > 0);
  });
  await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#board .tile img')];
    await Promise.all(
      imgs.map((img) =>
        typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve(),
      ),
    );
  });
}

export async function nextFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

export async function measureGameLayout(page) {
  return page.evaluate(() => {
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };
    const isVisible = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const se = document.scrollingElement || document.documentElement;
    const q = (sel) => document.querySelector(sel);

    const boardEl = q('#board');
    const frameEl = q('.board-frame');
    const tileEls = [...document.querySelectorAll('#board .tile[data-row][data-col]')];
    const tiles = tileEls.map((el) => ({
      row: Number(el.dataset.row),
      col: Number(el.dataset.col),
      value: el.dataset.value,
      rect: rectOf(el),
    }));

    const info = (sel) => {
      const el = q(sel);
      return { visible: isVisible(el), rect: rectOf(el) };
    };

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: {
        width: se.scrollWidth,
        height: se.scrollHeight,
        clientWidth: se.clientWidth,
        clientHeight: se.clientHeight,
        bodyScrollWidth: document.body.scrollWidth,
        bodyScrollHeight: document.body.scrollHeight,
      },
      board: rectOf(boardEl),
      boardFrame: rectOf(frameEl),
      tiles,
      sideHero: info('.side-hero'),
      sideLegend: info('#buddy-legend'),
      gameSide: info('.game-side'),
      hud: info('.hud'),
      gameActions: info('.game-actions'),
      gameBrand: info('.game-brand'),
      boardTip: info('.board-tip'),
      hudCards: [...document.querySelectorAll('.hud-card')].map((el) => ({
        visible: isVisible(el),
        rect: rectOf(el),
      })),
      hudColumns: getComputedStyle(q('.hud')).gridTemplateColumns,
      legendItems: document.querySelectorAll('#buddy-legend .legend-item').length,
      actionButtons: [...document.querySelectorAll('.game-actions .btn')].map((el) => ({
        visible: isVisible(el),
        rect: rectOf(el),
      })),
      titleScreenVisible: isVisible(q('#title-screen')),
    };
  });
}

/** Assertions shared by every viewport for the in-game layout. */
export function assertGameFitsViewport(metrics, label = '') {
  const prefix = label ? `${label}: ` : '';
  const { viewport: vp, scroll, board, boardFrame, tiles } = metrics;

  expect(scroll.width, `${prefix}no horizontal overflow (scrollWidth)`).toBeLessThanOrEqual(
    vp.width + 1,
  );
  expect(scroll.bodyScrollWidth, `${prefix}no horizontal overflow (body.scrollWidth)`).toBeLessThanOrEqual(
    vp.width + 1,
  );
  expect(scroll.height, `${prefix}no vertical scroll (scrollHeight)`).toBeLessThanOrEqual(
    vp.height + 1,
  );
  expect(scroll.bodyScrollHeight, `${prefix}no vertical scroll (body.scrollHeight)`).toBeLessThanOrEqual(
    vp.height + 1,
  );

  for (const [name, rect] of [
    ['#board', board],
    ['.board-frame', boardFrame],
  ]) {
    expect(rect, `${prefix}${name} exists`).toBeTruthy();
    expect(rect.width, `${prefix}${name} width > 0`).toBeGreaterThan(0);
    expect(rect.left, `${prefix}${name} left edge inside viewport`).toBeGreaterThanOrEqual(-0.51);
    expect(rect.top, `${prefix}${name} top edge inside viewport`).toBeGreaterThanOrEqual(-0.51);
    expect(rect.right, `${prefix}${name} right edge inside viewport`).toBeLessThanOrEqual(vp.width + 0.51);
    expect(rect.bottom, `${prefix}${name} bottom edge inside viewport`).toBeLessThanOrEqual(vp.height + 0.51);
  }

  expect(board.width, `${prefix}board is square (width)`).toBeCloseTo(board.height, 0);
  expect(Math.abs(board.width - board.height), `${prefix}board square delta`).toBeLessThanOrEqual(1.5);

  expect(tiles.length, `${prefix}64 tiles`).toBe(64);
  const seen = new Set();
  for (const tile of tiles) {
    seen.add(`${tile.row},${tile.col}`);
    expect(tile.rect.width, `${prefix}tile ${tile.row},${tile.col} width >= 44px`).toBeGreaterThanOrEqual(
      43.95,
    );
    expect(tile.rect.height, `${prefix}tile ${tile.row},${tile.col} height >= 44px`).toBeGreaterThanOrEqual(
      43.95,
    );
    expect(
      Math.abs(tile.rect.width - tile.rect.height),
      `${prefix}tile ${tile.row},${tile.col} is square`,
    ).toBeLessThanOrEqual(1.2);
  }
  expect(seen.size, `${prefix}unique tile coordinates`).toBe(64);
}

export function screenshotPath(projectName, kind) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  return path.join(SCREENSHOTS_DIR, `${projectName}-${kind}.png`);
}

/** Match color for an encoded board value (-1 Color Bomb, null holes/invalid). */
export function matchColor(value) {
  return tileColor(value);
}
