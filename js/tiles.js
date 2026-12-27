// Tile metadata for Teste Crush — the six approved v2 "teste" egg buddies.
// Pure data, no DOM, no dependencies.
//
// Sheet order is 3 columns x 2 rows, matching engine tile values 0..5:
//   0 -> tile-0-0   1 -> tile-0-1   2 -> tile-0-2
//   3 -> tile-1-0   4 -> tile-1-1   5 -> tile-1-2
//
// Each entry is frozen and exposes:
//   id        engine tile value (0..5)
//   key       short stable identifier ('coral', 'pink', ...)
//   name      friendly display name ('Coral', 'Strawberry', ...)
//   color     body colour as a #RRGGBB hex string (for CSS glows/particles/legends)
//   bodyColor approved cast body-colour description (README / AGENTS.md wording)
//   mood      approved mood / pose description
//   accessory the single approved small accessory
//   sprite    repo-relative path to the transparent 256px PNG (sprites/…_256.png)
//
// Usage:
//   import { TILES, getTile } from './tiles.js';
//   TILES[board[row][col]].sprite   // current sprite for a board cell
//   getTile(3)                      // throws RangeError for ids outside 0..5

export const TILES = Object.freeze([
  Object.freeze({
    id: 0,
    key: 'coral',
    name: 'Coral',
    color: '#FF8A75',
    bodyColor: 'warm coral red',
    mood: 'joyful open smile, thumbs-up',
    accessory: 'sporty yellow-white sweatband',
    sprite: 'sprites/tile-0-0_256.png',
  }),
  Object.freeze({
    id: 1,
    key: 'pink',
    name: 'Strawberry',
    color: '#FF9BB8',
    bodyColor: 'strawberry pink',
    mood: 'sleepy, half-closed eyes',
    accessory: 'nightcap with pom-pom',
    sprite: 'sprites/tile-0-1_256.png',
  }),
  Object.freeze({
    id: 2,
    key: 'yellow',
    name: 'Butter',
    color: '#FFE07A',
    bodyColor: 'butter yellow',
    mood: 'winking, cheeky grin, hand on hip',
    accessory: 'small red bow tie',
    sprite: 'sprites/tile-0-2_256.png',
  }),
  Object.freeze({
    id: 3,
    key: 'green',
    name: 'Sprout',
    color: '#A8E6A3',
    bodyColor: 'soft pastel green',
    mood: 'surprised, hands on cheeks',
    accessory: 'tiny two-leaf sprout',
    sprite: 'sprites/tile-1-0_256.png',
  }),
  Object.freeze({
    id: 4,
    key: 'blue',
    name: 'Sky',
    color: '#A9D6F5',
    bodyColor: 'powder blue',
    mood: 'shy, hands clasped, blushing',
    accessory: 'tiny round glasses',
    sprite: 'sprites/tile-1-1_256.png',
  }),
  Object.freeze({
    id: 5,
    key: 'purple',
    name: 'Lavender',
    color: '#C7A6F2',
    bodyColor: 'lavender purple',
    mood: 'excited, starry eyes, arms raised',
    accessory: 'small striped party hat',
    sprite: 'sprites/tile-1-2_256.png',
  }),
]);

/**
 * Look up a tile's metadata by engine tile value.
 * @param {number} id integer in 0..5 (board cell value)
 * @returns {typeof TILES[number]}
 * @throws {RangeError} when id is not an integer in 0..5
 */
export function getTile(id) {
  if (!Number.isInteger(id) || id < 0 || id >= TILES.length) {
    throw new RangeError(`getTile: id must be an integer in 0..${TILES.length - 1}, got ${String(id)}`);
  }
  return TILES[id];
}
