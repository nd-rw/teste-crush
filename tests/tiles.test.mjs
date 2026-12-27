// Unit tests for js/tiles.js (PLAN.md Phase C).
// Run with: node --test tests/tiles.test.mjs
//
// The six tile types must match the approved v2 cast in README.md / AGENTS.md:
// sheet order = 3 columns x 2 rows, sprites/tile-0-0 .. tile-1-2, each with a
// distinct friendly name, colour and 256px sprite that really exists on disk.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TILES, getTile } from '../js/tiles.js';
import { TILE_TYPES } from '../js/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Expected metadata straight from the README / AGENTS approved cast table.
const EXPECTED_CAST = [
  {
    id: 0,
    sprite: 'sprites/tile-0-0_256.png',
    name: 'Coral',
    key: 'coral',
    bodyColor: 'warm coral red',
    mood: 'joyful open smile, thumbs-up',
    accessory: 'sporty yellow-white sweatband',
    moodPattern: /joyful.*smile/i,
    accessoryPattern: /sweatband/i,
  },
  {
    id: 1,
    sprite: 'sprites/tile-0-1_256.png',
    name: 'Strawberry',
    key: 'pink',
    bodyColor: 'strawberry pink',
    mood: 'sleepy, half-closed eyes',
    accessory: 'nightcap with pom-pom',
    moodPattern: /sleepy/i,
    accessoryPattern: /nightcap/i,
  },
  {
    id: 2,
    sprite: 'sprites/tile-0-2_256.png',
    name: 'Butter',
    key: 'yellow',
    bodyColor: 'butter yellow',
    mood: 'winking, cheeky grin, hand on hip',
    accessory: 'small red bow tie',
    moodPattern: /wink/i,
    accessoryPattern: /bow tie/i,
  },
  {
    id: 3,
    sprite: 'sprites/tile-1-0_256.png',
    name: 'Sprout',
    key: 'green',
    bodyColor: 'soft pastel green',
    mood: 'surprised, hands on cheeks',
    accessory: 'tiny two-leaf sprout',
    moodPattern: /surprised/i,
    accessoryPattern: /sprout/i,
  },
  {
    id: 4,
    sprite: 'sprites/tile-1-1_256.png',
    name: 'Sky',
    key: 'blue',
    bodyColor: 'powder blue',
    mood: 'shy, hands clasped, blushing',
    accessory: 'tiny round glasses',
    moodPattern: /shy/i,
    accessoryPattern: /glasses/i,
  },
  {
    id: 5,
    sprite: 'sprites/tile-1-2_256.png',
    name: 'Lavender',
    key: 'purple',
    bodyColor: 'lavender purple',
    mood: 'excited, starry eyes, arms raised',
    accessory: 'small striped party hat',
    moodPattern: /excited/i,
    accessoryPattern: /party hat/i,
  },
];

describe('tiles metadata', () => {
  test('exports exactly 6 tiles matching the engine tile type count', () => {
    assert.ok(Array.isArray(TILES));
    assert.equal(TILES.length, 6);
    assert.equal(TILES.length, TILE_TYPES);
  });

  test('ids are 0..5 in sheet order and getTile(id) returns the matching entry', () => {
    assert.deepEqual(TILES.map((t) => t.id), [0, 1, 2, 3, 4, 5]);
    for (let id = 0; id < 6; id++) {
      assert.equal(getTile(id), TILES[id]);
      assert.equal(getTile(id).id, id);
    }
  });

  test('getTile rejects ids outside 0..5 or non-integers', () => {
    for (const bad of [-1, 6, 99, 1.5, '0', null, undefined, NaN]) {
      assert.throws(() => getTile(bad), RangeError, `getTile(${String(bad)}) should throw RangeError`);
    }
  });

  test('every entry exposes the required documented fields', () => {
    for (const tile of TILES) {
      assert.ok(Number.isInteger(tile.id));
      assert.equal(typeof tile.key, 'string');
      assert.ok(tile.key.length > 0);
      assert.equal(typeof tile.name, 'string');
      assert.ok(tile.name.length > 0);
      assert.equal(typeof tile.color, 'string');
      assert.match(tile.color, /^#[0-9a-fA-F]{6}$/, `tile ${tile.id} colour should be a 6-digit hex colour`);
      assert.equal(typeof tile.bodyColor, 'string');
      assert.ok(tile.bodyColor.length > 0);
      assert.equal(typeof tile.mood, 'string');
      assert.ok(tile.mood.length > 0);
      assert.equal(typeof tile.accessory, 'string');
      assert.ok(tile.accessory.length > 0);
      assert.equal(typeof tile.sprite, 'string');
      assert.ok(tile.sprite.length > 0);
    }
  });

  test('names, keys, colours, sprites and ids are all distinct', () => {
    const unique = (values) => new Set(values).size;
    assert.equal(unique(TILES.map((t) => t.id)), 6);
    assert.equal(unique(TILES.map((t) => t.name)), 6, 'all six buddy names distinct');
    assert.equal(unique(TILES.map((t) => t.key)), 6, 'all six keys distinct');
    assert.equal(unique(TILES.map((t) => t.color.toLowerCase())), 6, 'all six colours distinct');
    assert.equal(unique(TILES.map((t) => t.sprite)), 6, 'all six sprite paths distinct');
  });

  test('metadata matches the approved v2 cast table (name, colour, pose, accessory, sprite)', () => {
    for (const expected of EXPECTED_CAST) {
      const tile = TILES[expected.id];
      assert.equal(tile.id, expected.id);
      assert.equal(tile.sprite, expected.sprite, `tile ${expected.id} sprite path`);
      assert.equal(tile.name, expected.name, `tile ${expected.id} name`);
      assert.equal(tile.key, expected.key, `tile ${expected.id} key`);
      assert.equal(tile.bodyColor, expected.bodyColor, `tile ${expected.id} body colour descriptor`);
      assert.equal(tile.mood, expected.mood, `tile ${expected.id} mood/pose`);
      assert.equal(tile.accessory, expected.accessory, `tile ${expected.id} accessory`);
      assert.match(tile.mood, expected.moodPattern);
      assert.match(tile.accessory, expected.accessoryPattern);
    }
  });

  test('sprite paths follow sprites/tile-{row}-{col}_256.png for the 3x2 sheet', () => {
    const expectedPaths = [
      'sprites/tile-0-0_256.png',
      'sprites/tile-0-1_256.png',
      'sprites/tile-0-2_256.png',
      'sprites/tile-1-0_256.png',
      'sprites/tile-1-1_256.png',
      'sprites/tile-1-2_256.png',
    ];
    assert.deepEqual(TILES.map((t) => t.sprite), expectedPaths);
    for (const sprite of expectedPaths) {
      assert.ok(sprite.startsWith('sprites/'), 'relative path for static hosting');
      assert.ok(sprite.endsWith('_256.png'));
    }
  });

  test('entries are immutable so UI code cannot corrupt shared tile metadata', () => {
    assert.ok(Object.isFrozen(TILES));
    for (const tile of TILES) assert.ok(Object.isFrozen(tile));
  });
});

describe('tile sprite files', () => {
  test('all six 256px sprites exist as real, non-empty PNG files', () => {
    for (const tile of TILES) {
      const filePath = path.join(ROOT, tile.sprite);
      assert.ok(fs.existsSync(filePath), `${tile.sprite} should exist at ${filePath}`);
      const stat = fs.statSync(filePath);
      assert.ok(stat.isFile(), `${tile.sprite} should be a regular file`);
      assert.ok(stat.size > 0, `${tile.sprite} should not be empty`);

      const fd = fs.openSync(filePath, 'r');
      try {
        const header = Buffer.alloc(8);
        fs.readSync(fd, header, 0, 8, 0);
        assert.deepEqual(header, PNG_SIGNATURE, `${tile.sprite} should have a PNG signature`);
      } finally {
        fs.closeSync(fd);
      }
    }
  });

  test('the 416px masters backing each 256px sprite also exist', () => {
    for (const tile of TILES) {
      const master = tile.sprite.replace(/_256\.png$/, '.png');
      assert.notEqual(master, tile.sprite);
      const filePath = path.join(ROOT, master);
      assert.ok(fs.existsSync(filePath), `${master} should exist`);
      assert.ok(fs.statSync(filePath).size > 0);
    }
  });
});
