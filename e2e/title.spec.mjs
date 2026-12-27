import { test, expect } from '@playwright/test';
import {
  SEED,
  trackIssues,
  expectClean,
  gameUrl,
  waitForAssetsReady,
  decodeSprites,
  waitForBoardImagesDecoded,
} from './helpers.mjs';

test.describe('title screen', () => {
  test('title art loads cleanly, Play is accessible and enters the board, all six sprites decode', async ({
    page,
  }, testInfo) => {
    const issues = trackIssues(page);
    const isPortrait = testInfo.project.name.includes('portrait') || testInfo.project.name === 'iphone15pro';

    await page.goto(gameUrl({ seed: SEED, motion: 'off', debug: false }));
    await waitForAssetsReady(page);

    // No partial/external requests while loading the title screen.
    expect(issues.badResponses, 'title screen 404/HTTP errors').toEqual([]);
    expect(issues.externalRequests, 'title screen external requests').toEqual([]);
    expect(issues.failedRequests, 'title screen failed requests').toEqual([]);

    const titleScreen = page.locator('#title-screen');
    await expect(titleScreen).toBeVisible();

    // Title art always decodes; landscape shows the key art, portrait shows the
    // generated portrait backdrop with the existing transparent logo + buddies.
    const titleArt = page.locator('#title-art');
    await expect
      .poll(
        () =>
          titleArt.evaluate((img) => ({
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          })),
        { message: 'title key art should decode' },
      )
      .toMatchObject({ complete: true, naturalWidth: 1344, naturalHeight: 756 });
    if (isPortrait) {
      await expect(titleArt).toBeHidden();
      await expect(page.locator('.title-hero-logo')).toBeVisible();
      await expect(page.locator('.title-hero-buddies img')).toHaveCount(6);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              getComputedStyle(document.querySelector('#title-screen')).backgroundImage.includes(
                'title-bg-portrait.jpg',
              ) &&
              [...document.querySelectorAll('.title-hero-buddies img')].every(
                (img) => img.complete && img.naturalWidth > 0,
              ),
          ),
        )
        .toBe(true);
    } else {
      await expect(titleArt).toBeVisible();
    }

    // The six buddy sprites all load and decode.
    const sprites = await decodeSprites(page);
    expect(sprites).toHaveLength(6);
    for (const sprite of sprites) {
      expect(sprite.ok, `${sprite.src} loads`).toBe(true);
      expect(sprite.decoded, `${sprite.src} decodes`).toBe(true);
      expect(sprite.naturalWidth, `${sprite.src} naturalWidth > 0`).toBeGreaterThan(0);
      expect(sprite.naturalHeight, `${sprite.src} naturalHeight > 0`).toBeGreaterThan(0);
    }

    // Play button is reachable and has an accessible name.
    const playButton = page.getByRole('button', { name: 'Play', exact: true });
    await expect(playButton).toBeVisible();
    await expect(playButton).toBeEnabled();
    await expect(page.locator('#play-button')).toHaveAccessibleName('Play');
    await expect(page.locator('#how-to-play-button')).toHaveAccessibleName('How to play');

    await playButton.click();

    // Play enters the game board with 64 tiles and decoded sprite images.
    await expect(page.locator('#game-screen')).toBeVisible();
    await expect(titleScreen).toBeHidden();
    await expect(page.locator('#board .tile')).toHaveCount(64);
    await waitForBoardImagesDecoded(page);

    const tileState = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#board .tile[data-row][data-col][data-value]')];
      const uniqueSprites = new Set(tiles.map((t) => t.querySelector('img')?.getAttribute('src')));
      return {
        count: tiles.length,
        allDecoded: tiles.every((t) => {
          const img = t.querySelector('img');
          return img && img.complete && img.naturalWidth > 0;
        }),
        uniqueSprites: [...uniqueSprites],
      };
    });
    expect(tileState.count).toBe(64);
    expect(tileState.allDecoded).toBe(true);
    expect(tileState.uniqueSprites.length).toBeGreaterThanOrEqual(1);

    // Also verify every sprite element anywhere on the page decoded.
    const domDecoded = await page.evaluate(() =>
      [...document.images]
        .filter((img) => img.getAttribute('src'))
        .every((img) => img.complete && img.naturalWidth > 0),
    );
    expect(domDecoded, 'every rendered image should be decoded').toBe(true);

    expectClean(issues);
  });
});
