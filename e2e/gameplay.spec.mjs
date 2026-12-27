import { test, expect } from '@playwright/test';
import {
  SEED,
  trackIssues,
  expectClean,
  openGame,
  getState,
  waitForIdle,
  waitForMove,
  tileLocator,
  tapTile,
  findLegalTapSwap,
  findInvalidAdjacentSwap,
  playValidTapMove,
  dragSwap,
  readBoardDom,
  waitForAssetsReady,
  installTestAudioShim,
  measureGameLayout,
  assertGameFitsViewport,
} from './helpers.mjs';
import { findMatches, findSquares } from '../js/engine.js';
import { specialKind, isSpecial, tileColor } from '../js/specials.js';

/** Color-aware: plain tiles and colored specials match by tileColor; Color Bomb never matches. */
function findAnyMatch(board) {
  return findMatches(board).length > 0;
}

async function assertStableBoard(page, state, label = '') {
  expect(findAnyMatch(state.board), `${label} board has no pending matches`).toBe(false);
  expect(findSquares(state.board), `${label} board has no pending 2x2 squares`).toEqual([]);
  expect(state.board.flat().every((v) => v === null || isSpecial(v) || (Number.isInteger(v) && v >= 0 && v <= 5))).toBe(true);
  expect(state.legalMoves.length, `${label} board has at least one legal move`).toBeGreaterThan(0);
  expect(state.busy, `${label} not busy`).toBe(false);
  const domBoard = await readBoardDom(page);
  expect(domBoard, `${label} DOM board matches session board`).toEqual(state.board);
}

/** Dispatch real PointerEvents at a tile to prove paused dialogs block input. */
async function tryPointerTapOnTile(page, coord) {
  await page.evaluate(({ row, col }) => {
    const tile = document.querySelector(
      `#board .tile[data-row="${row}"][data-col="${col}"]`,
    );
    if (!tile) throw new Error('tile missing');
    const r = tile.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 17,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
    };
    tile.dispatchEvent(new PointerEvent('pointerdown', init));
    window.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
    tile.click();
  }, coord);
}

test.describe('gameplay', () => {
  test.beforeEach(async ({ page, browserName }) => {
    await installTestAudioShim(page, browserName);
  });

  test('seeded board renders 64 square tiles matching session state', async ({ page }) => {
    const issues = trackIssues(page);
    await openGame(page);
    const state = await getState(page);

    expect(state.screen).toBe('game');
    expect(state.configuredSeed).toBe(SEED);
    expect(state.seed).toBe(SEED);
    expect(state.stats).toMatchObject({ score: 0, moves: 0 });
    expect(state.board).toHaveLength(8);
    expect(state.board.every((row) => row.length === 8)).toBe(true);
    expect(state.board.flat().every((v) => Number.isInteger(v) && v >= 0 && v <= 5)).toBe(true);
    expect(findAnyMatch(state.board)).toBe(false);
    expect(state.legalMoves.length).toBeGreaterThan(0);
    expect(state.lastMove).toBeNull();
    expect(state.busy).toBe(false);

    const dom = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#board .tile[data-row][data-col][data-value]')];
      return tiles.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          row: Number(el.dataset.row),
          col: Number(el.dataset.col),
          value: Number(el.dataset.value),
          width: r.width,
          height: r.height,
        };
      });
    });
    expect(dom).toHaveLength(64);
    expect(new Set(dom.map((t) => `${t.row},${t.col}`)).size).toBe(64);
    for (const tile of dom) {
      expect(Math.abs(tile.width - tile.height), `tile ${tile.row},${tile.col} square`).toBeLessThanOrEqual(1.2);
      expect(tile.width).toBeGreaterThan(0);
    }
    expect(await readBoardDom(page)).toEqual(state.board);
    expect(await page.locator('#score').textContent()).toBe('0');
    expect(await page.locator('#moves').textContent()).toBe('0');
    expect(await page.locator('#cascade').textContent()).toBe('×1');

    expectClean(issues);
  });

  test('tap-select then tap-adjacent swaps legally, scores lastMove.gained, and resolves stably', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page);

    const before = await getState(page);
    const { a, b } = findLegalTapSwap(before);
    const nextId = before.moveId + 1;

    await tapTile(page, a, hasTouch);
    await expect(tileLocator(page, a)).toHaveClass(/is-selected/);
    await expect(tileLocator(page, a)).toHaveAttribute('aria-pressed', 'true');
    await tapTile(page, b, hasTouch);

    const after = await waitForMove(page, nextId);
    const last = after.lastMove;
    expect(last.id).toBe(nextId);
    expect(last.ok).toBe(true);
    expect(last.source).toBe('tap');
    expect(last.a).toEqual(a);
    expect(last.b).toEqual(b);
    expect(last.finished).toBe(true);
    expect(last.gained).toBeGreaterThan(0);
    expect(last.cascades).toBeGreaterThanOrEqual(1);
    expect(last.eventTypes[0]).toBe('swap');
    expect(last.eventTypes).toContain('match');
    expect(last.eventTypes).toContain('cascade-end');
    expect(last.eventTypes).toContain('score');

    expect(after.stats.score).toBe(before.stats.score + last.gained);
    expect(after.stats.moves).toBe(before.stats.moves + 1);
    expect(last.score).toBe(after.stats.score);
    expect(last.moves).toBe(after.stats.moves);
    expect(after.stats.best).toBe(Math.max(before.stats.best, after.stats.score));

    await expect(page.locator('#score')).toHaveText(String(after.stats.score));
    await expect(page.locator('#best-score')).toHaveText(String(after.stats.best));
    await expect(page.locator('#moves')).toHaveText(String(after.stats.moves));
    await expect(page.locator('#cascade')).toHaveText('×1');
    await expect(page.locator('#board')).toHaveAttribute('aria-busy', 'false');

    await assertStableBoard(page, after, 'after tap swap');
    expectClean(issues);
  });

  test('drag/swipe pointer gesture performs valid swaps', async ({ page }) => {
    const issues = trackIssues(page);
    await openGame(page);

    let before = await getState(page);
    for (let i = 0; i < 2; i++) {
      const move = findLegalTapSwap(before);
      const nextId = before.moveId + 1;
      await dragSwap(page, move.a, move.b);
      const after = await waitForMove(page, nextId);

      expect(after.lastMove.ok, `swipe ${i + 1} ok`).toBe(true);
      expect(after.lastMove.source, `swipe ${i + 1} source`).toBe('swipe');
      expect(after.lastMove.a, `swipe ${i + 1} a`).toEqual(move.a);
      expect(after.lastMove.b, `swipe ${i + 1} b`).toEqual(move.b);
      expect(after.lastMove.finished).toBe(true);
      expect(after.lastMove.gained).toBeGreaterThan(0);
      expect(after.stats.score).toBe(before.stats.score + after.lastMove.gained);
      expect(after.stats.moves).toBe(before.stats.moves + 1);
      await expect(page.locator('#score')).toHaveText(String(after.stats.score));
      await expect(page.locator('#moves')).toHaveText(String(after.stats.moves));
      await assertStableBoard(page, after, `after swipe ${i + 1}`);
      before = after;
    }

    expectClean(issues);
  });

  test('invalid swap gets .is-invalid feedback, reverts, and consumes nothing', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page);

    const before = await getState(page);
    const { a, b } = findInvalidAdjacentSwap(before);
    const nextId = before.moveId + 1;

    await tapTile(page, a, hasTouch);
    await expect(tileLocator(page, a)).toHaveClass(/is-selected/);
    await tapTile(page, b, hasTouch);

    const after = await waitForMove(page, nextId);
    expect(after.lastMove.id).toBe(nextId);
    expect(after.lastMove.ok).toBe(false);
    expect(after.lastMove.finished).toBe(true);
    expect(after.lastMove.source).toBe('tap');
    expect(after.lastMove.a).toEqual(a);
    expect(after.lastMove.b).toEqual(b);
    expect(after.lastMove.gained).toBe(0);
    expect(after.lastMove.cascades).toBe(0);
    expect(after.lastMove.eventTypes).toEqual(['revert']);
    expect(after.lastEvent).toBe('revert');

    // Both tiles visibly carry the invalid-swap feedback class.
    await expect(tileLocator(page, a)).toHaveClass(/is-invalid/);
    await expect(tileLocator(page, b)).toHaveClass(/is-invalid/);

    // Nothing changed: board, score, moves, legal moves and HUD are untouched.
    expect(after.board).toEqual(before.board);
    expect(after.stats.score).toBe(before.stats.score);
    expect(after.stats.score).toBe(0);
    expect(after.stats.moves).toBe(before.stats.moves);
    expect(after.stats.moves).toBe(0);
    expect(after.legalMoves.length).toBe(before.legalMoves.length);
    expect(after.busy).toBe(false);
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#moves')).toHaveText('0');
    expect(await readBoardDom(page)).toEqual(before.board);

    expectClean(issues);
  });

  test('dead fixture auto-reshuffles with toast and becomes playable', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page, { fixture: 'dead' });

    // Toast visible immediately with the friendly reshuffle message.
    const toast = page.locator('#toast');
    await expect(toast).toBeVisible();
    await expect(toast).toHaveClass(/is-visible/);
    await expect(toast).toHaveAttribute('data-tone', 'shuffle');
    await expect(toast).toHaveAttribute('aria-hidden', 'false');
    await expect(toast).toContainText(/shuffl/i);

    const state = await getState(page);
    expect(state.fixture).toBe('dead');
    expect(state.screen).toBe('game');
    expect(state.busy).toBe(false);
    expect(state.lastEvent).toBe('reshuffle');
    expect(state.legalMoves.length).toBeGreaterThan(0);
    expect(findAnyMatch(state.board)).toBe(false);
    expect(state.stats).toMatchObject({ score: 0, moves: 0 });
    expect(await readBoardDom(page)).toEqual(state.board);

    // Playable again: a legal swap resolves normally.
    const { before, after } = await playValidTapMove(page, hasTouch);
    expect(after.lastMove.ok).toBe(true);
    expect(after.lastMove.finished).toBe(true);
    expect(after.stats.score).toBe(before.stats.score + after.lastMove.gained);
    expect(after.stats.score).toBeGreaterThan(0);
    expect(after.stats.moves).toBe(1);
    await expect(page.locator('#score')).toHaveText(String(after.stats.score));
    await assertStableBoard(page, after, 'after dead-fixture reshuffle move');

    expectClean(issues);
  });

  test('pause and how-to-play dialogs block input and resume cleanly', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page);

    const initial = await getState(page);
    const probe = findLegalTapSwap(initial).a;

    // --- Pause dialog ------------------------------------------------------
    await page.locator('#pause-button').click();
    await expect(page.locator('#pause-dialog')).toBeVisible();
    await expect
      .poll(async () => {
        const s = await getState(page);
        return { paused: s.paused, dialogOpen: s.dialogOpen };
      })
      .toEqual({ paused: true, dialogOpen: true });

    await tryPointerTapOnTile(page, probe);
    const whilePaused = await getState(page);
    expect(whilePaused.paused).toBe(true);
    expect(whilePaused.dialogOpen).toBe(true);
    expect(whilePaused.moveId).toBe(initial.moveId);
    expect(whilePaused.board).toEqual(initial.board);
    expect(whilePaused.stats.moves).toBe(0);
    await expect(tileLocator(page, probe)).not.toHaveClass(/is-selected/);
    await expect(page.locator('#pause-dialog')).toBeVisible();

    await page.locator('#resume-button').click();
    await expect(page.locator('#pause-dialog')).toBeHidden();
    await expect
      .poll(async () => {
        const s = await getState(page);
        return { paused: s.paused, dialogOpen: s.dialogOpen };
      })
      .toEqual({ paused: false, dialogOpen: false });

    const afterResumeMove = await playValidTapMove(page, hasTouch);
    expect(afterResumeMove.after.lastMove.ok).toBe(true);
    expect(afterResumeMove.after.stats.moves).toBe(1);
    expect(afterResumeMove.after.stats.score).toBeGreaterThan(0);

    // --- How-to-play dialog ------------------------------------------------
    const beforeHow = afterResumeMove.after;
    await page.locator('#how-button').click();
    await expect(page.locator('#how-dialog')).toBeVisible();
    await expect
      .poll(async () => {
        const s = await getState(page);
        return { paused: s.paused, dialogOpen: s.dialogOpen };
      })
      .toEqual({ paused: true, dialogOpen: true });
    await expect(page.locator('#how-dialog .legend-grid--detail .legend-item')).toHaveCount(6);

    await tryPointerTapOnTile(page, findLegalTapSwap(beforeHow).a);
    const whileHow = await getState(page);
    expect(whileHow.dialogOpen).toBe(true);
    expect(whileHow.moveId).toBe(beforeHow.moveId);
    expect(whileHow.board).toEqual(beforeHow.board);
    expect(whileHow.stats.moves).toBe(beforeHow.stats.moves);
    await expect(page.locator('#how-dialog')).toBeVisible();

    await page.locator('#how-close-button').click();
    await expect(page.locator('#how-dialog')).toBeHidden();
    await expect
      .poll(async () => {
        const s = await getState(page);
        return { paused: s.paused, dialogOpen: s.dialogOpen };
      })
      .toEqual({ paused: false, dialogOpen: false });

    const afterHowMove = await playValidTapMove(page, hasTouch);
    expect(afterHowMove.after.lastMove.ok).toBe(true);
    expect(afterHowMove.after.stats.moves).toBe(2);
    await assertStableBoard(page, afterHowMove.after, 'after dialogs');

    expectClean(issues);
  });

  test('best score persists after a page reload', async ({ page }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page);

    const initial = await getState(page);
    expect(initial.stats.best).toBe(0);

    const { after } = await playValidTapMove(page, hasTouch);
    const best = after.stats.best;
    expect(best).toBeGreaterThan(0);
    expect(best).toBe(Math.max(initial.stats.best, after.stats.score));
    await expect(page.locator('#best-score')).toHaveText(String(best));
    expect(
      await page.evaluate(() => window.localStorage.getItem('teste-crush.best')),
    ).toBe(String(best));

    await page.reload();
    await waitForAssetsReady(page);
    await expect(page.locator('#title-screen')).toBeVisible();
    await expect(page.locator('#play-button')).toBeVisible();
    const titleState = await getState(page);
    expect(titleState.screen).toBe('title');

    await page.locator('#play-button').click();
    await expect(page.locator('#game-screen')).toBeVisible();
    await expect(page.locator('#board .tile')).toHaveCount(64);
    await page.waitForFunction(() => {
      const s = window.__teste.getState();
      return s.screen === 'game' && !s.busy;
    });

    const reloaded = await getState(page);
    expect(reloaded.stats.score).toBe(0);
    expect(reloaded.stats.moves).toBe(0);
    expect(reloaded.stats.best).toBe(best);
    expect(reloaded.board).toEqual(initial.board);
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#best-score')).toHaveText(String(best));
    await expect(page.locator('#moves')).toHaveText('0');

    expectClean(issues);
  });

  test('restart button and pause-restart start a fresh board while keeping best', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    await openGame(page);

    const initial = await getState(page);
    const gen0 = initial.generation;

    const firstMove = await playValidTapMove(page, hasTouch);
    const best = firstMove.after.stats.best;
    expect(firstMove.after.stats.score).toBeGreaterThan(0);
    expect(firstMove.after.stats.moves).toBe(1);

    // --- Restart button ----------------------------------------------------
    await page.locator('#restart-button').click();
    await page.waitForFunction(
      (gen) => {
        const s = window.__teste.getState();
        return s.generation === gen && s.screen === 'game' && !s.busy && s.stats.moves === 0;
      },
      gen0 + 1,
    );
    const restarted = await getState(page);
    expect(restarted.generation).toBe(gen0 + 1);
    expect(restarted.stats.score).toBe(0);
    expect(restarted.stats.moves).toBe(0);
    expect(restarted.stats.best).toBe(best);
    expect(restarted.board).toEqual(initial.board);
    expect(restarted.lastMove).toBeNull();
    expect(restarted.seed).toBe(initial.seed);
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#moves')).toHaveText('0');
    await expect(page.locator('#best-score')).toHaveText(String(best));
    await expect(page.locator('#cascade')).toHaveText('×1');
    expect(await readBoardDom(page)).toEqual(initial.board);

    // --- Pause → Restart game ---------------------------------------------
    const secondMove = await playValidTapMove(page, hasTouch);
    expect(secondMove.after.stats.moves).toBe(1);
    expect(secondMove.after.stats.score).toBeGreaterThan(0);

    await page.locator('#pause-button').click();
    await expect(page.locator('#pause-dialog')).toBeVisible();
    await page.locator('#pause-restart-button').click();
    await expect(page.locator('#pause-dialog')).toBeHidden();
    await page.waitForFunction(
      (gen) => {
        const s = window.__teste.getState();
        return s.generation === gen && s.screen === 'game' && !s.busy && s.stats.moves === 0;
      },
      gen0 + 2,
    );
    const restarted2 = await getState(page);
    expect(restarted2.generation).toBe(gen0 + 2);
    expect(restarted2.paused).toBe(false);
    expect(restarted2.dialogOpen).toBe(false);
    expect(restarted2.stats.score).toBe(0);
    expect(restarted2.stats.moves).toBe(0);
    expect(restarted2.stats.best).toBeGreaterThanOrEqual(best);
    expect(restarted2.board).toEqual(initial.board);
    expect(restarted2.lastMove).toBeNull();
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#moves')).toHaveText('0');
    await waitForIdle(page);

    expectClean(issues);
  });

  test('a match of 4 or more shows the centered transparent pug WebP for a few seconds', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    // Seed 47: valid swap (0,1)<->(1,1) creates a horizontal run of 4.
    await openGame(page, { seed: 47 });
    const before = await getState(page);
    const a = { row: 0, col: 1 };
    const b = { row: 1, col: 1 };
    expect(before.legalMoves).toContainEqual({ a, b });
    const nextId = before.moveId + 1;

    await tapTile(page, a, hasTouch);
    await tapTile(page, b, hasTouch);
    const after = await waitForMove(page, nextId);
    expect(after.lastMove.ok).toBe(true);
    expect(after.lastMove.gained).toBeGreaterThanOrEqual(140);

    const pug = page.locator('#pug-overlay');
    await expect(pug).toHaveClass(/is-visible/);
    await expect(pug).toHaveAttribute('aria-hidden', 'false');
    const pugArt = pug.locator('.pug-art');
    await expect(pugArt).toHaveAttribute('src', 'art/pug-pooping.webp');
    await expect(pug.locator('.pug-bark')).toHaveCount(0);
    await expect(pug).not.toContainText('WOOF!');
    expect((await getState(page)).pugVisible).toBe(true);

    // The animated WebP (640x360) loads completely before geometry checks.
    await page.waitForFunction(() => {
      const img = document.querySelector('#pug-overlay .pug-art');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    const pugInfo = await pugArt.evaluate((img) => ({
      src: img.getAttribute('src'),
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
    }));
    expect(pugInfo).toEqual({
      src: 'art/pug-pooping.webp',
      complete: true,
      naturalWidth: 640,
      naturalHeight: 360,
    });

    // Transparency guard: the top-left corner of the artwork is transparent
    // (no baked checkerboard background) in every frame of the animation.
    const cornerAlpha = await pugArt.evaluate(async (img) => {
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // complete + naturalWidth > 0 already confirmed the image decoded.
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      // 9-arg drawImage samples the source's top-left 1x1 pixel (not a whole-image downscale).
      ctx.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    });
    expect(cornerAlpha).toBe(0);

    // Centered at ~40% of the viewport width, 16:9, fully inside the viewport.
    const geom = await pugArt.evaluate((img) => {
      const r = img.getBoundingClientRect();
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    expect(Math.abs(geom.width - geom.vw * 0.4)).toBeLessThanOrEqual(2);
    expect(Math.abs(geom.left + geom.width / 2 - geom.vw / 2)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(geom.top + geom.height / 2 - geom.vh / 2)).toBeLessThanOrEqual(1.5);
    expect(geom.width / geom.height).toBeCloseTo(16 / 9, 2);
    expect(geom.left).toBeGreaterThanOrEqual(0);
    expect(geom.top).toBeGreaterThanOrEqual(0);
    expect(geom.right).toBeLessThanOrEqual(geom.vw);
    expect(geom.bottom).toBeLessThanOrEqual(geom.vh);

    // It lasts for a few seconds, then auto-hides.
    await expect(pug).not.toHaveClass(/is-visible/, { timeout: 6_000 });
    await expect(pug).toHaveAttribute('aria-hidden', 'true');
    expect((await getState(page)).pugVisible).toBe(false);

    expectClean(issues);
  });

  test('?combo4=1 reveals a Test 4-combo button that plays a 4-match and pops the pug', async ({
    page,
  }) => {
    const issues = trackIssues(page);
    // Seed 47 has exactly one legal 4-run move: (0,1)<->(1,1).
    await openGame(page, { seed: 47, combo4: true });
    const before = await getState(page);

    const button = page.locator('#combo4-button');
    await expect(button).toBeVisible();
    await expect(button).toContainText(/4-combo/i);
    await expect(button).toHaveAccessibleName(/4-match/i);

    // The pill sits fully inside the viewport, clear of the board, tappable.
    const pill = await page.evaluate(() => {
      const b = document.getElementById('combo4-button').getBoundingClientRect();
      const board = document.getElementById('board').getBoundingClientRect();
      return {
        left: b.left,
        top: b.top,
        right: b.right,
        bottom: b.bottom,
        height: b.height,
        boardLeft: board.left,
        boardTop: board.top,
        boardRight: board.right,
        boardBottom: board.bottom,
        vw: window.innerWidth,
        vh: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
      };
    });
    expect(pill.left).toBeGreaterThanOrEqual(0);
    expect(pill.top).toBeGreaterThanOrEqual(0);
    expect(pill.right).toBeLessThanOrEqual(pill.vw);
    expect(pill.bottom).toBeLessThanOrEqual(pill.vh);
    expect(pill.height).toBeGreaterThanOrEqual(43.95);
    expect(pill.scrollW).toBeLessThanOrEqual(pill.vw);
    expect(pill.scrollH).toBeLessThanOrEqual(pill.vh);
    const overlapsBoard =
      pill.left < pill.boardRight &&
      pill.right > pill.boardLeft &&
      pill.top < pill.boardBottom &&
      pill.bottom > pill.boardTop;
    expect(overlapsBoard, 'combo4 button must not cover board tiles').toBe(false);

    await button.click();
    const after = await waitForMove(page, before.moveId + 1);
    expect(after.lastMove.ok).toBe(true);
    expect(after.lastMove.source).toBe('combo4');
    expect(after.lastMove.gained).toBeGreaterThanOrEqual(140);
    expect(after.stats.moves).toBe(before.stats.moves + 1);

    const pug = page.locator('#pug-overlay');
    await expect(pug).toHaveClass(/is-visible/);
    await expect(pug).toHaveAttribute('aria-hidden', 'false');
    await expect(pug.locator('.pug-art')).toHaveAttribute('src', 'art/pug-pooping.webp');
    expect((await getState(page)).pugVisible).toBe(true);

    expectClean(issues);
  });

  test('seed 47 4-match creates a visible striped special candy and tapping it activates it directly', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    // Seed 47: valid swap (0,1)<->(1,1) creates a horizontal run of 4 -> Striped.
    await openGame(page, { seed: 47 });
    const before = await getState(page);
    const a = { row: 0, col: 1 };
    const b = { row: 1, col: 1 };
    expect(before.legalMoves).toContainEqual({ a, b });

    const id1 = before.moveId + 1;
    await tapTile(page, a, hasTouch);
    await tapTile(page, b, hasTouch);
    const afterSwap = await waitForMove(page, id1);
    expect(afterSwap.lastMove.ok).toBe(true);
    expect(afterSwap.lastMove.source).toBe('tap');
    expect(afterSwap.lastMove.gained).toBeGreaterThanOrEqual(140);

    // A visible special tile with an inline SVG badge must exist on the board.
    const specials = await page.evaluate(() => {
      return [...document.querySelectorAll('#board .tile[data-special]')].map((el) => {
        const tileRect = el.getBoundingClientRect();
        const badge = el.querySelector('.tile-special');
        const badgeRect = badge ? badge.getBoundingClientRect() : null;
        const img = el.querySelector('img');
        const cs = badge ? getComputedStyle(badge) : null;
        return {
          row: Number(el.dataset.row),
          col: Number(el.dataset.col),
          value: Number(el.dataset.value),
          special: el.dataset.special,
          hasSvg: Boolean(el.querySelector('.tile-special svg')),
          badgeVisible: Boolean(
            badge &&
              cs &&
              cs.display !== 'none' &&
              cs.visibility !== 'hidden' &&
              badgeRect &&
              badgeRect.width > 0 &&
              badgeRect.height > 0,
          ),
          aria: el.getAttribute('aria-label') || '',
          imgSrc: img ? img.getAttribute('src') || '' : '',
          tileRect: { left: tileRect.left, top: tileRect.top, right: tileRect.right, bottom: tileRect.bottom, width: tileRect.width, height: tileRect.height },
          badgeRect: badgeRect
            ? { left: badgeRect.left, top: badgeRect.top, right: badgeRect.right, bottom: badgeRect.bottom }
            : null,
        };
      });
    });
    expect(specials.length).toBeGreaterThanOrEqual(1);
    const sp = specials[0];
    expect(['stripedRow', 'stripedCol']).toContain(sp.special);
    expect(isSpecial(sp.value)).toBe(true);
    expect(specialKind(sp.value)).toBe(sp.special);
    expect(afterSwap.board[sp.row][sp.col]).toBe(sp.value);
    expect(sp.hasSvg).toBe(true);
    expect(sp.badgeVisible).toBe(true);
    expect(sp.imgSrc).toMatch(/^sprites\/tile-/);
    expect(sp.aria).toMatch(/striped candy/i);
    expect(sp.aria.toLowerCase()).toContain(sp.special === 'stripedRow' ? 'row' : 'column');
    // Badge stays inside the tile (no overflow / no layout resize).
    expect(sp.badgeRect.left).toBeGreaterThanOrEqual(sp.tileRect.left - 1);
    expect(sp.badgeRect.top).toBeGreaterThanOrEqual(sp.tileRect.top - 1);
    expect(sp.badgeRect.right).toBeLessThanOrEqual(sp.tileRect.right + 1);
    expect(sp.badgeRect.bottom).toBeLessThanOrEqual(sp.tileRect.bottom + 1);
    const metrics = await measureGameLayout(page);
    assertGameFitsViewport(metrics, `${testInfo.project.name} after special creation`);
    const box = await tileLocator(page, { row: sp.row, col: sp.col }).boundingBox();
    expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1.2);

    // Tap the special directly: it activates immediately (no selection).
    const id2 = afterSwap.moveId + 1;
    await tapTile(page, { row: sp.row, col: sp.col }, hasTouch);
    const after = await waitForMove(page, id2);
    expect(after.lastMove.id).toBe(id2);
    expect(after.lastMove.ok).toBe(true);
    expect(after.lastMove.source).toBe('tap');
    expect(after.lastMove.a).toEqual({ row: sp.row, col: sp.col });
    expect(after.lastMove.b).toBeNull();
    expect(after.lastMove.finished).toBe(true);
    expect(after.lastMove.eventTypes[0]).toBe('activate');
    expect(after.lastMove.eventTypes).toContain('match');
    expect(after.lastMove.eventTypes).toContain('cascade-end');
    expect(after.lastMove.eventTypes).toContain('score');
    expect(after.lastMove.gained).toBeGreaterThan(0);
    expect(after.stats.moves).toBe(afterSwap.stats.moves + 1);
    expect(after.stats.score).toBe(afterSwap.stats.score + after.lastMove.gained);
    expect(after.lastMove.score).toBe(after.stats.score);
    expect(after.board[sp.row][sp.col]).not.toBe(sp.value);
    await expect(page.locator('#board')).toHaveAttribute('aria-busy', 'false');
    await assertStableBoard(page, after, 'after special tap');
    expectClean(issues);
  });

  test('crafted digit fixture: 5-run swap creates a Color Bomb, then dragging it clears a color', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);
    // Match-free 8x8 board; swapping (1,2)<->(2,2) completes a horizontal 5-run.
    const fixture =
      '01234501,00300412,23050123,34501234,45012345,50123450,01234501,12345012';
    await openGame(page, { seed: 42, board: fixture });
    const before = await getState(page);
    expect(before.board).toEqual([
      [0, 1, 2, 3, 4, 5, 0, 1],
      [0, 0, 3, 0, 0, 4, 1, 2],
      [2, 3, 0, 5, 0, 1, 2, 3],
      [3, 4, 5, 0, 1, 2, 3, 4],
      [4, 5, 0, 1, 2, 3, 4, 5],
      [5, 0, 1, 2, 3, 4, 5, 0],
      [0, 1, 2, 3, 4, 5, 0, 1],
      [1, 2, 3, 4, 5, 0, 1, 2],
    ]);

    const id1 = before.moveId + 1;
    await tapTile(page, { row: 1, col: 2 }, hasTouch);
    await tapTile(page, { row: 2, col: 2 }, hasTouch);
    const afterFive = await waitForMove(page, id1);
    expect(afterFive.lastMove.ok).toBe(true);
    expect(afterFive.lastMove.gained).toBeGreaterThanOrEqual(190);

    const bombInfo = await page.evaluate(() => {
      const el = document.querySelector('#board .tile[data-special="colorBomb"]');
      if (!el) return null;
      const badge = el.querySelector('.tile-special');
      const badgeRect = badge ? badge.getBoundingClientRect() : null;
      const tileRect = el.getBoundingClientRect();
      const img = el.querySelector('img');
      return {
        row: Number(el.dataset.row),
        col: Number(el.dataset.col),
        value: Number(el.dataset.value),
        special: el.dataset.special,
        hasSvg: Boolean(el.querySelector('.tile-special svg')),
        badgeVisible: Boolean(
          badge &&
            getComputedStyle(badge).display !== 'none' &&
            badgeRect &&
            badgeRect.width > 0 &&
            badgeRect.height > 0,
        ),
        imgHasSrc: Boolean(img && img.hasAttribute('src')),
        aria: el.getAttribute('aria-label') || '',
        tileRect: { left: tileRect.left, top: tileRect.top, right: tileRect.right, bottom: tileRect.bottom },
        badgeRect: badgeRect
          ? { left: badgeRect.left, top: badgeRect.top, right: badgeRect.right, bottom: badgeRect.bottom }
          : null,
      };
    });
    expect(bombInfo, '5-run creates a Color Bomb tile').toBeTruthy();
    expect(bombInfo.special).toBe('colorBomb');
    expect(bombInfo.value).toBe(32);
    expect(specialKind(bombInfo.value)).toBe('colorBomb');
    expect(afterFive.board[bombInfo.row][bombInfo.col]).toBe(32);
    expect(bombInfo.hasSvg).toBe(true);
    expect(bombInfo.badgeVisible).toBe(true);
    expect(bombInfo.imgHasSrc).toBe(false);
    expect(bombInfo.aria).toMatch(/Color Bomb/i);
    expect(bombInfo.badgeRect.left).toBeGreaterThanOrEqual(bombInfo.tileRect.left - 1);
    expect(bombInfo.badgeRect.right).toBeLessThanOrEqual(bombInfo.tileRect.right + 1);
    expect(bombInfo.badgeRect.top).toBeGreaterThanOrEqual(bombInfo.tileRect.top - 1);
    expect(bombInfo.badgeRect.bottom).toBeLessThanOrEqual(bombInfo.tileRect.bottom + 1);

    // Pick a neighbouring plain tile to swap the Color Bomb with (drag path).
    const neighbours = [
      { row: bombInfo.row, col: bombInfo.col + 1 },
      { row: bombInfo.row + 1, col: bombInfo.col },
      { row: bombInfo.row, col: bombInfo.col - 1 },
      { row: bombInfo.row - 1, col: bombInfo.col },
    ];
    const neighbour = neighbours.find(
      (n) =>
        n.row >= 0 &&
        n.row < 8 &&
        n.col >= 0 &&
        n.col < 8 &&
        Number.isInteger(afterFive.board[n.row][n.col]) &&
        afterFive.board[n.row][n.col] >= 0 &&
        afterFive.board[n.row][n.col] <= 5,
    );
    expect(neighbour, 'Color Bomb has a plain neighbour').toBeTruthy();

    const id2 = afterFive.moveId + 1;
    await dragSwap(page, { row: bombInfo.row, col: bombInfo.col }, neighbour);
    const after = await waitForMove(page, id2);
    expect(after.lastMove.ok).toBe(true);
    expect(after.lastMove.source).toBe('swipe');
    expect(after.lastMove.eventTypes[0]).toBe('swap');
    expect(after.lastMove.eventTypes).toContain('match');
    expect(after.lastMove.gained).toBeGreaterThan(0);
    expect(after.stats.moves).toBe(afterFive.stats.moves + 1);
    expect(after.stats.score).toBe(afterFive.stats.score + after.lastMove.gained);
    await assertStableBoard(page, after, 'after Color Bomb swap');
    expectClean(issues);
  });
});
