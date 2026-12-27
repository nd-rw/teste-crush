import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import {
  SEED,
  trackIssues,
  expectClean,
  gameUrl,
  openGame,
  getState,
  waitForAssetsReady,
  waitForBoardImagesDecoded,
  nextFrames,
  measureGameLayout,
  assertGameFitsViewport,
  tapTile,
  findLegalTapSwap,
  waitForMove,
  readBoardDom,
  screenshotPath,
  installTestAudioShim,
} from './helpers.mjs';

const PORTRAIT_PROJECTS = new Set([
  'iphone15pro',
  'duo-folded-portrait',
  'duo-unfolded-portrait',
]);
const HERO_LANDSCAPE_PROJECTS = new Set(['duo-unfolded-landscape', 'desktop-smoke']);

function expectRectInViewport(rect, vp, label) {
  expect(rect, `${label} exists`).toBeTruthy();
  expect(rect.width, `${label} width > 0`).toBeGreaterThan(0);
  expect(rect.height, `${label} height > 0`).toBeGreaterThan(0);
  expect(rect.left, `${label} left inside viewport`).toBeGreaterThanOrEqual(-0.51);
  expect(rect.top, `${label} top inside viewport`).toBeGreaterThanOrEqual(-0.51);
  expect(rect.right, `${label} right inside viewport`).toBeLessThanOrEqual(vp.width + 0.51);
  expect(rect.bottom, `${label} bottom inside viewport`).toBeLessThanOrEqual(vp.height + 0.51);
}

test.describe('responsive layout', () => {
  test.beforeEach(async ({ page, browserName }) => {
    await installTestAudioShim(page, browserName);
  });

  test('gameplay fits the viewport with a square board and >=44px tiles', async ({
    page,
  }) => {
    const issues = trackIssues(page);
    await openGame(page);
    const metrics = await measureGameLayout(page);

    assertGameFitsViewport(metrics, test.info().project.name);
    expect(metrics.titleScreenVisible).toBe(false);
    expectClean(issues);
  });

  test('side panel appears in landscape and collapses in portrait/compact layouts', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const projectName = testInfo.project.name;
    await openGame(page);
    const metrics = await measureGameLayout(page);
    const vp = metrics.viewport;

    assertGameFitsViewport(metrics, projectName);

    if (HERO_LANDSCAPE_PROJECTS.has(projectName)) {
      // Unfolded Duo landscape (and desktop): hero side panel visible, right of board.
      expect(metrics.sideHero.visible, `${projectName}: side hero visible`).toBe(true);
      expect(metrics.sideLegend.visible, `${projectName}: side legend visible`).toBe(true);
      expect(metrics.hud.visible, `${projectName}: HUD visible`).toBe(true);
      expect(metrics.gameActions.visible, `${projectName}: actions visible`).toBe(true);
      expect(metrics.legendItems, `${projectName}: six legend buddies`).toBe(6);

      for (const [name, info] of [
        ['.side-hero', metrics.sideHero],
        ['#buddy-legend', metrics.sideLegend],
        ['.hud', metrics.hud],
        ['.game-actions', metrics.gameActions],
      ]) {
        expectRectInViewport(info.rect, vp, `${projectName}: ${name}`);
        expect(
          info.rect.left,
          `${projectName}: ${name} should be to the right of the board`,
        ).toBeGreaterThanOrEqual(metrics.board.right - 1);
      }

      expect(metrics.hudCards).toHaveLength(4);
      for (const card of metrics.hudCards) {
        expect(card.visible, `${projectName}: HUD card visible`).toBe(true);
        expectRectInViewport(card.rect, vp, `${projectName}: HUD card`);
      }
      expect(metrics.actionButtons).toHaveLength(3);
      for (const btn of metrics.actionButtons) {
        expect(btn.visible, `${projectName}: action button visible`).toBe(true);
        expectRectInViewport(btn.rect, vp, `${projectName}: action button`);
        expect(btn.rect.height, `${projectName}: action button touch target height`).toBeGreaterThanOrEqual(43.95);
      }
    } else if (PORTRAIT_PROJECTS.has(projectName)) {
      // Portrait: side extras hidden, compact brand + 4-card HUD + board + actions.
      expect(metrics.sideHero.visible, `${projectName}: side hero hidden`).toBe(false);
      expect(metrics.sideLegend.visible, `${projectName}: side legend hidden`).toBe(false);
      expect(metrics.gameBrand.visible, `${projectName}: compact brand visible`).toBe(true);
      expect(metrics.hud.visible, `${projectName}: compact HUD visible`).toBe(true);
      expectRectInViewport(metrics.hud.rect, vp, `${projectName}: HUD`);
      expectRectInViewport(metrics.gameActions.rect, vp, `${projectName}: actions`);
      expect(metrics.gameBrand.rect.bottom, `${projectName}: brand above HUD`).toBeLessThanOrEqual(
        metrics.hud.rect.top + 0.5,
      );
      expect(metrics.hud.rect.bottom, `${projectName}: HUD above board`).toBeLessThanOrEqual(
        metrics.board.top + 0.5,
      );

      expect(metrics.hudCards).toHaveLength(4);
      expect(
        metrics.hudColumns.trim().split(/\s+/),
        `${projectName}: compact HUD is a single 4-card row`,
      ).toHaveLength(4);
      const tops = metrics.hudCards.map((c) => c.rect.top);
      for (const card of metrics.hudCards) {
        expect(card.visible, `${projectName}: HUD card visible`).toBe(true);
        expectRectInViewport(card.rect, vp, `${projectName}: HUD card`);
        expect(Math.abs(card.rect.top - tops[0]), `${projectName}: HUD cards aligned`).toBeLessThanOrEqual(1);
      }
      // Compact HUD stays shallow so the board gets the remaining height.
      expect(metrics.hud.rect.height, `${projectName}: compact HUD height`).toBeLessThanOrEqual(80);

      expect(metrics.actionButtons).toHaveLength(3);
      for (const btn of metrics.actionButtons) {
        expect(btn.visible, `${projectName}: action button visible`).toBe(true);
        expectRectInViewport(btn.rect, vp, `${projectName}: action button`);
        expect(btn.rect.height, `${projectName}: action button touch target height`).toBeGreaterThanOrEqual(43.95);
      }
    } else {
      // Compact landscape (678x466): board left, tight right rail, side extras hidden.
      expect(projectName).toBe('duo-folded-landscape');
      expect(metrics.sideHero.visible, `${projectName}: side hero hidden`).toBe(false);
      expect(metrics.sideLegend.visible, `${projectName}: side legend hidden`).toBe(false);
      expect(metrics.gameSide.visible, `${projectName}: side rail visible`).toBe(true);
      expectRectInViewport(metrics.gameSide.rect, vp, `${projectName}: side rail`);
      expect(
        metrics.gameSide.rect.left,
        `${projectName}: side rail right of board`,
      ).toBeGreaterThanOrEqual(metrics.board.right - 1);
      expect(metrics.gameBrand.visible, `${projectName}: brand visible`).toBe(true);
      expect(metrics.hud.visible, `${projectName}: HUD visible`).toBe(true);
      expect(metrics.gameActions.visible, `${projectName}: actions visible`).toBe(true);
      expect(
        metrics.hudColumns.trim().split(/\s+/),
        `${projectName}: compact 2x2 HUD grid`,
      ).toHaveLength(2);
      expect(metrics.hudCards).toHaveLength(4);
      for (const card of metrics.hudCards) {
        expect(card.visible, `${projectName}: HUD card visible`).toBe(true);
        expectRectInViewport(card.rect, vp, `${projectName}: HUD card`);
      }
      expect(metrics.actionButtons).toHaveLength(3);
      for (const btn of metrics.actionButtons) {
        expect(btn.visible, `${projectName}: action button visible`).toBe(true);
        expectRectInViewport(btn.rect, vp, `${projectName}: action button`);
        expect(btn.rect.height, `${projectName}: action button touch target height`).toBeGreaterThanOrEqual(43.95);
      }
    }

    expectClean(issues);
  });

  test('live resize from portrait to 890x626 keeps the same score and board', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);

    await page.setViewportSize({ width: 393, height: 852 });
    await openGame(page);
    await nextFrames(page);

    const before = await getState(page);
    const { a, b } = findLegalTapSwap(before);
    const nextId = before.moveId + 1;
    await tapTile(page, a, hasTouch);
    await tapTile(page, b, hasTouch);
    const afterMove = await waitForMove(page, nextId);
    expect(afterMove.stats.score).toBeGreaterThan(0);
    expect(afterMove.stats.moves).toBe(1);
    const expectedBoard = afterMove.board;
    const expectedScore = afterMove.stats.score;
    const expectedMoves = afterMove.stats.moves;
    const expectedGeneration = afterMove.generation;
    const expectedSeed = afterMove.seed;

    // Simulate fold → unfold into the 890×626 hero landscape.
    await page.setViewportSize({ width: 890, height: 626 });
    await page.waitForFunction(() => window.innerWidth === 890 && window.innerHeight === 626);
    await nextFrames(page);

    const resized = await getState(page);
    expect(resized.board, 'board survives resize').toEqual(expectedBoard);
    expect(resized.stats.score, 'score survives resize').toBe(expectedScore);
    expect(resized.stats.moves, 'moves survive resize').toBe(expectedMoves);
    expect(resized.generation, 'no new session created by resize').toBe(expectedGeneration);
    expect(resized.seed, 'seed survives resize').toBe(expectedSeed);
    expect(await readBoardDom(page), 'DOM board survives resize').toEqual(expectedBoard);
    await expect(page.locator('#score')).toHaveText(String(expectedScore));

    const metrics = await measureGameLayout(page);
    expect(metrics.viewport).toEqual({ width: 890, height: 626 });
    assertGameFitsViewport(metrics, 'resized 890x626');
    expect(metrics.sideHero.visible, 'resized: side hero visible').toBe(true);
    expect(metrics.sideLegend.visible, 'resized: side legend visible').toBe(true);
    expect(metrics.sideHero.rect.left, 'resized: side hero right of board').toBeGreaterThanOrEqual(
      metrics.board.right - 1,
    );
    expect(metrics.sideLegend.rect.left, 'resized: side legend right of board').toBeGreaterThanOrEqual(
      metrics.board.right - 1,
    );

    // Board remains interactive after resize.
    const moveAfterResize = findLegalTapSwap(resized);
    const nextId2 = resized.moveId + 1;
    await tapTile(page, moveAfterResize.a, hasTouch);
    await tapTile(page, moveAfterResize.b, hasTouch);
    const played = await waitForMove(page, nextId2);
    expect(played.lastMove.ok).toBe(true);
    expect(played.stats.moves).toBe(expectedMoves + 1);

    expectClean(issues);
  });

  test('prefers-reduced-motion gives an instant, animation-free run', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const hasTouch = Boolean(testInfo.project.use.hasTouch);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(gameUrl({ seed: SEED, motion: null, debug: true }));
    await waitForAssetsReady(page);
    await expect(page.locator('#play-button')).toBeVisible();
    await page.locator('#play-button').click();
    await expect(page.locator('#game-screen')).toBeVisible();
    await expect(page.locator('#board .tile')).toHaveCount(64);
    await page.waitForFunction(() => {
      const s = window.__teste.getState();
      return s.screen === 'game' && !s.busy;
    });

    const motion = await page.evaluate(() => {
      const parseDur = (value) =>
        Math.max(
          0,
          ...String(value)
            .split(',')
            .map((part) => {
              const s = part.trim();
              if (s.endsWith('ms')) return parseFloat(s) / 1000;
              if (s.endsWith('s')) return parseFloat(s);
              return 0;
            }),
        );
      const samples = ['.tile-art', '.hud-card', '.btn', '.board-frame'].map((sel) => {
        const el = document.querySelector(sel);
        const cs = getComputedStyle(el);
        return {
          sel,
          animationDuration: parseDur(cs.animationDuration),
          transitionDuration: parseDur(cs.transitionDuration),
        };
      });
      return {
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        dataMotion: document.documentElement.dataset.motion,
        samples,
      };
    });

    expect(motion.reduced).toBe(true);
    expect(motion.dataMotion).toBe('off');
    for (const sample of motion.samples) {
      expect(sample.animationDuration, `${sample.sel} animation duration instant`).toBeLessThanOrEqual(
        0.001,
      );
      expect(sample.transitionDuration, `${sample.sel} transition duration instant`).toBeLessThanOrEqual(
        0.001,
      );
    }

    // With reduced motion, a swap resolves synchronously — no waiting/animating.
    const before = await getState(page);
    const { a, b } = findLegalTapSwap(before);
    const nextId = before.moveId + 1;
    await tapTile(page, a, hasTouch);
    await tapTile(page, b, hasTouch);
    const immediate = await getState(page);

    expect(immediate.busy, 'swap already resolved without busy wait').toBe(false);
    expect(immediate.lastMove, 'lastMove recorded').toBeTruthy();
    expect(immediate.lastMove.id).toBe(nextId);
    expect(immediate.lastMove.ok).toBe(true);
    expect(immediate.lastMove.finished, 'swap finished immediately').toBe(true);
    expect(immediate.lastMove.gained).toBeGreaterThan(0);
    expect(immediate.stats.score).toBe(before.stats.score + immediate.lastMove.gained);
    expect(immediate.stats.moves).toBe(1);
    await expect(page.locator('#score')).toHaveText(String(immediate.stats.score));

    expectClean(issues);
  });

  test('captures deterministic title and gameplay screenshots', async ({ page }, testInfo) => {
    const issues = trackIssues(page);
    const projectName = testInfo.project.name;

    await page.goto(gameUrl({ seed: SEED, motion: 'off', debug: true }));
    await waitForAssetsReady(page);
    await page.waitForFunction(() => window.__teste.getState().assetsReady === true);
    await expect(page.locator('#title-screen')).toBeVisible();
    await page.waitForFunction(() => {
      const imgs = [...document.images].filter(
        (img) =>
          img.getAttribute('src') &&
          !(img.loading === 'lazy' && img.offsetParent === null),
      );
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    });
    await page.evaluate(async () => {
      const imgs = [...document.images].filter(
        (img) =>
          img.getAttribute('src') &&
          !(img.loading === 'lazy' && img.offsetParent === null),
      );
      await Promise.all(
        imgs.map((img) =>
          typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve(),
        ),
      );
    });
    await nextFrames(page);

    const titleShot = screenshotPath(projectName, 'title');
    await page.screenshot({ path: titleShot });
    expect(fs.existsSync(titleShot), `title screenshot exists: ${titleShot}`).toBe(true);
    expect(fs.statSync(titleShot).size, 'title screenshot non-empty').toBeGreaterThan(0);

    await page.locator('#play-button').click();
    await expect(page.locator('#game-screen')).toBeVisible();
    await expect(page.locator('#board .tile')).toHaveCount(64);
    await page.waitForFunction(() => {
      const s = window.__teste.getState();
      return s.screen === 'game' && !s.busy && s.stats.moves === 0;
    });
    await waitForBoardImagesDecoded(page);
    await nextFrames(page);

    const gameplayShot = screenshotPath(projectName, 'gameplay');
    await page.screenshot({ path: gameplayShot });
    expect(fs.existsSync(gameplayShot), `gameplay screenshot exists: ${gameplayShot}`).toBe(true);
    expect(fs.statSync(gameplayShot).size, 'gameplay screenshot non-empty').toBeGreaterThan(0);

    expectClean(issues);
  });
});
