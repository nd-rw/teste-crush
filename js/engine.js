// Teste Crush board engine — PURE match-3 logic, no DOM, no dependencies.
//
// CONVENTIONS
// -----------
// • A board is a 2D array indexed as board[row][col], row 0 = top, col 0 = left.
//   Values are plain tile type integers (0..TILE_TYPES-1, default 0..5) OR
//   encoded special tile integers from js/specials.js (8 + kindIndex*6 + color);
//   null marks an empty cell (cleared tiles before gravity refills them).
//   Match detection is color-aware via specials.tileColor(): colored specials
//   match by color, Color Bomb (color -1) never matches and acts as a gap.
// • A cell coordinate is always an object { row, col } with zero-based integers.
//   Functions never mutate coordinates passed in.
// • RNG injection: every function that needs randomness accepts either an RNG
//   function `() => float in [0, 1)` (see js/rng.js mulberry32) as its argument,
//   or an options object `{ rng, ... }`, e.g. createBoard(rng),
//   createBoard({ rng, rows, cols, types }), applyGravity(board, rng),
//   applyGravity(board, { rng }), shuffleBoard(board, rng). If no RNG is
//   provided, Math.random is used.
// • Mutation: swapCells, clearCells, applyGravity and shuffleBoard mutate the
//   board passed in and return it (applyGravity returns a details object whose
//   `board` property is the same mutated board). createBoard, findMatches,
//   matchedCells, canSwap, validMoves, hasValidMove, scoreRuns, areAdjacent
//   never mutate their inputs (canSwap temporarily swaps and restores).
// • Reminder: these functions are pure with respect to the outside world: they
//   only read/mutate the arguments given to them.

import { randomInt, shuffleArray, resolveRng } from './rng.js';
import { tileColor, specialKind, isSpecial } from './specials.js';

export const DEFAULT_ROWS = 8;
export const DEFAULT_COLS = 8;
export const TILE_TYPES = 6;

/** Points per unique matched cell before cascade multiplier. */
export const BASE_CELL_SCORE = 30;
/** Extra run bonus for each tile beyond the first 3 in a run (4-run +20, 5-run +40, 6-run +60...). */
export const RUN_BONUS_PER_EXTRA = 20;

const MAX_BOARD_ATTEMPTS = 1000;
const MAX_SHUFFLE_ATTEMPTS = 500;

// ---------------------------------------------------------------------------
// Small internal helpers
// ---------------------------------------------------------------------------

/** Treat an argument that is already an options object as such; wrap anything else as { rng }. */
function asOptions(rngOrOptions) {
  if (rngOrOptions !== null && typeof rngOrOptions === 'object') return rngOrOptions;
  return { rng: rngOrOptions };
}

/** Parse createBoard's flexible (rng, options) / ({rng, ...options}) signature. */
function parseBoardOptions(rngOrOptions, maybeOptions) {
  const extra = maybeOptions !== null && typeof maybeOptions === 'object' ? maybeOptions : {};
  if (rngOrOptions !== null && typeof rngOrOptions === 'object') {
    return { ...rngOrOptions, ...extra };
  }
  return { ...extra, rng: rngOrOptions };
}

function assertPositiveInt(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
}

function boardDims(board) {
  const rows = Array.isArray(board) ? board.length : 0;
  const cols = rows > 0 && Array.isArray(board[0]) ? board[0].length : 0;
  return { rows, cols };
}

function inBounds(board, coord) {
  if (!coord || !Number.isInteger(coord.row) || !Number.isInteger(coord.col)) return false;
  const { rows, cols } = boardDims(board);
  return coord.row >= 0 && coord.row < rows && coord.col >= 0 && coord.col < cols;
}

function assertCoord(board, coord, fnName) {
  if (!inBounds(board, coord)) {
    throw new RangeError(
      `${fnName}: coordinate (${coord && coord.row}, ${coord && coord.col}) is outside the board`,
    );
  }
}

/** Value at (row, col) or null when out of bounds / empty. */
function valueAt(board, row, col) {
  const { rows, cols } = boardDims(board);
  if (row < 0 || row >= rows || col < 0 || col >= cols) return null;
  const v = board[row][col];
  return v === undefined ? null : v;
}

/**
 * True when the tile at coord is part of a horizontal or vertical run of 3+.
 * Matching is color-aware: plain tiles and colored specials match by their
 * match color; a Color Bomb (color < 0) never matches and acts as a gap.
 */
function hasMatchAt(board, coord) {
  const value = valueAt(board, coord.row, coord.col);
  const color = tileColor(value);
  if (color === null || color < 0) return false;

  let horizontal = 1;
  for (let c = coord.col - 1; tileColor(valueAt(board, coord.row, c)) === color; c--) horizontal++;
  for (let c = coord.col + 1; tileColor(valueAt(board, coord.row, c)) === color; c++) horizontal++;
  if (horizontal >= 3) return true;

  let vertical = 1;
  for (let r = coord.row - 1; tileColor(valueAt(board, r, coord.col)) === color; r--) vertical++;
  for (let r = coord.row + 1; tileColor(valueAt(board, r, coord.col)) === color; r++) vertical++;
  return vertical >= 3;
}

/**
 * Fill a fresh board so it contains no run of 3+ (ignoring whether it has a
 * legal move). Picks uniformly among values that do not complete a run with
 * already-placed cells. One RNG call per cell, row-major.
 */
function fillWithoutMatches(rows, cols, types, rng) {
  const board = Array.from({ length: rows }, () => new Array(cols).fill(null));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let forbiddenA = -1;
      let forbiddenB = -1;
      if (c >= 2 && board[r][c - 1] === board[r][c - 2]) {
        forbiddenA = board[r][c - 1];
      }
      if (r >= 2 && board[r - 1][c] === board[r - 2][c]) {
        forbiddenB = board[r - 1][c];
      }
      // Pick uniformly among the values that do not complete a run.
      const allowed = [];
      for (let v = 0; v < types; v++) {
        if (v !== forbiddenA && v !== forbiddenB) allowed.push(v);
      }
      board[r][c] = allowed[randomInt(rng, allowed.length)];
    }
  }
  return board;
}

// ---------------------------------------------------------------------------
// createBoard
// ---------------------------------------------------------------------------

/**
 * Create a full board with no initial matches and at least one legal move.
 *
 * Signatures:
 *   createBoard(rng, { rows = 8, cols = 8, types = 6 } = {})
 *   createBoard({ rng, rows = 8, cols = 8, types = 6 })
 *
 * @param {(() => number)|object} [rngOrOptions]
 * @param {{rows?: number, cols?: number, types?: number}} [maybeOptions]
 * @returns {number[][]} full board (no nulls)
 */
export function createBoard(rngOrOptions, maybeOptions) {
  const options = parseBoardOptions(rngOrOptions, maybeOptions);
  const rng = resolveRng(options);
  const rows = options.rows ?? DEFAULT_ROWS;
  const cols = options.cols ?? DEFAULT_COLS;
  const types = options.types ?? TILE_TYPES;

  assertPositiveInt(rows, 'rows');
  assertPositiveInt(cols, 'cols');
  assertPositiveInt(types, 'types');
  if (types < 3 && (rows >= 3 || cols >= 3)) {
    throw new RangeError(`createBoard: types must be at least 3 for boards this size (got ${types})`);
  }

  for (let attempt = 0; attempt < MAX_BOARD_ATTEMPTS; attempt++) {
    const board = fillWithoutMatches(rows, cols, types, rng);
    if (hasValidMove(board)) return board;
  }
  throw new Error(
    `createBoard: could not build a playable ${rows}x${cols} board with ${types} tile types`,
  );
}

// ---------------------------------------------------------------------------
// Match detection
// ---------------------------------------------------------------------------

/**
 * Find every horizontal and vertical run of 3 or more equal, non-null tiles.
 *
 * Returns runs in a deterministic order:
 *   1. horizontal runs, scanned row by row, left to right;
 *   2. vertical runs, scanned column by column, top to bottom.
 * Intersecting runs (L/T/+ shapes) are reported as SEPARATE runs, each with
 * its own `length` and ordered `cells` list. So an L of 3+3 yields two runs of
 * length 3 that share one cell.
 *
 * @param {(number|null)[][]} board
 * @returns {{orientation: 'h'|'v', length: number, cells: {row: number, col: number}[]}[]}
 */
export function findMatches(board) {
  const { rows, cols } = boardDims(board);
  const runs = [];

  // Horizontal runs. Cells match by match color (tileColor), so a theoretic
  // pair of same-colored specials also joins a run; Color Bomb (color -1)
  // never matches and breaks runs.
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      const color = tileColor(board[r][c]);
      if (color === null || color < 0) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < cols && tileColor(board[r][end]) === color) end++;
      if (end - c >= 3) {
        const cells = [];
        for (let k = c; k < end; k++) cells.push({ row: r, col: k });
        runs.push({ orientation: 'h', length: end - c, cells });
      }
      c = end;
    }
  }

  // Vertical runs.
  for (let c = 0; c < cols; c++) {
    let r = 0;
    while (r < rows) {
      const color = tileColor(board[r][c]);
      if (color === null || color < 0) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < rows && tileColor(board[end][c]) === color) end++;
      if (end - r >= 3) {
        const cells = [];
        for (let k = r; k < end; k++) cells.push({ row: k, col: c });
        runs.push({ orientation: 'v', length: end - r, cells });
      }
      r = end;
    }
  }

  return runs;
}

/**
 * Find every 2×2 block of four same-color non-null tiles. Matching is
 * color-aware (tileColor) and Color Bomb (color < 0) never forms a square.
 * Blocks are scanned top-left row-major; each square lists its cells
 * row-major (top-left, top-right, bottom-left, bottom-right).
 *
 * @param {(number|null)[][]} board
 * @returns {{orientation: 'square', length: 4, color: number, cells: {row: number, col: number}[]}[]}
 */
export function findSquares(board) {
  const { rows, cols } = boardDims(board);
  const squares = [];
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const color = tileColor(board[r][c]);
      if (color === null || color < 0) continue;
      if (
        tileColor(board[r][c + 1]) === color &&
        tileColor(board[r + 1][c]) === color &&
        tileColor(board[r + 1][c + 1]) === color
      ) {
        squares.push({
          orientation: 'square',
          length: 4,
          color,
          cells: [
            { row: r, col: c },
            { row: r, col: c + 1 },
            { row: r + 1, col: c },
            { row: r + 1, col: c + 1 },
          ],
        });
      }
    }
  }
  return squares;
}

/**
 * All cells that belong to at least one match, de-duplicated and sorted
 * row-major (row ascending, then col ascending).
 * @param {(number|null)[][]} board
 * @returns {{row: number, col: number}[]}
 */
export function matchedCells(board) {
  const seen = new Map();
  for (const run of findMatches(board)) {
    for (const c of run.cells) {
      seen.set(`${c.row},${c.col}`, { row: c.row, col: c.col });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.row - b.row || a.col - b.col);
}

// ---------------------------------------------------------------------------
// Adjacency / swapping
// ---------------------------------------------------------------------------

/**
 * True when two cells are orthogonally adjacent (up/down/left/right).
 * Board-independent: diagonals, the same cell, and any other distance are false.
 * @param {{row: number, col: number}} a
 * @param {{row: number, col: number}} b
 * @returns {boolean}
 */
export function areAdjacent(a, b) {
  if (!a || !b) return false;
  if (!Number.isInteger(a.row) || !Number.isInteger(a.col)) return false;
  if (!Number.isInteger(b.row) || !Number.isInteger(b.col)) return false;
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
}

/**
 * Swap the values of two cells in place. Returns the same board.
 * Throws RangeError if either coordinate is outside the board.
 * @param {(number|null)[][]} board
 * @param {{row: number, col: number}} a
 * @param {{row: number, col: number}} b
 * @returns {(number|null)[][]}
 */
export function swapCells(board, a, b) {
  assertCoord(board, a, 'swapCells');
  assertCoord(board, b, 'swapCells');
  const tmp = board[a.row][a.col];
  board[a.row][a.col] = board[b.row][b.col];
  board[b.row][b.col] = tmp;
  return board;
}

/**
 * True when `a` and `b` are in-bounds, orthogonally adjacent, hold non-null
 * tiles, and the swap is legal. Swapping identical tiles is rejected (no-op),
 * except two Color Bombs (which clear the whole board).
 *
 * Legal when:
 *   1. swapping would put at least one swapped tile into a color run of 3+
 *      (match detection is color-aware via tileColor), OR
 *   2. either tile is a Color Bomb — it can swap with any adjacent non-null
 *      tile (including another Color Bomb).
 *
 * Mystery / Lucky and other non-colorBomb specials only swap via a normal
 * color match (rule 1). The board is never left modified.
 * @param {(number|null)[][]} board
 * @param {{row: number, col: number}} a
 * @param {{row: number, col: number}} b
 * @returns {boolean}
 */
export function canSwap(board, a, b) {
  if (!areAdjacent(a, b)) return false;
  if (!inBounds(board, a) || !inBounds(board, b)) return false;
  const va = board[a.row][a.col];
  const vb = board[b.row][b.col];
  if (va === null || va === undefined || vb === null || vb === undefined) return false;

  const bombA = specialKind(va) === 'colorBomb';
  const bombB = specialKind(vb) === 'colorBomb';
  if (va === vb && !(bombA && bombB)) return false; // swapping identical tiles changes nothing
  if (bombA || bombB) return true;

  board[a.row][a.col] = vb;
  board[b.row][b.col] = va;
  try {
    return hasMatchAt(board, a) || hasMatchAt(board, b);
  } finally {
    board[a.row][a.col] = va;
    board[b.row][b.col] = vb;
  }
}

/**
 * Every legal swap on the board. Each unordered adjacent pair is listed once,
 * with `a` above/left of `b`: `{ a: {row, col}, b: {row, col} }`. Order is
 * deterministic (row-major scanning, right swap before down swap); the board
 * is not mutated.
 * @param {(number|null)[][]} board
 * @returns {{a: {row: number, col: number}, b: {row: number, col: number}}[]}
 */
export function validMoves(board) {
  const { rows, cols } = boardDims(board);
  const moves = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = { row: r, col: c };
      if (c + 1 < cols) {
        const b = { row: r, col: c + 1 };
        if (canSwap(board, a, b)) moves.push({ a, b });
      }
      if (r + 1 < rows) {
        const b = { row: r + 1, col: c };
        if (canSwap(board, a, b)) moves.push({ a, b });
      }
    }
  }
  return moves;
}

/**
 * True when at least one legal swap exists. Does not mutate the board.
 * @param {(number|null)[][]} board
 * @returns {boolean}
 */
export function hasValidMove(board) {
  const { rows, cols } = boardDims(board);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = { row: r, col: c };
      if (c + 1 < cols && canSwap(board, a, { row: r, col: c + 1 })) return true;
      if (r + 1 < rows && canSwap(board, a, { row: r + 1, col: c })) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Clearing, gravity, shuffling
// ---------------------------------------------------------------------------

/**
 * Set the given cells to null in place (duplicates are harmless). Returns the
 * same board. Throws RangeError for an out-of-bounds cell.
 * @param {(number|null)[][]} board
 * @param {{row: number, col: number}[]} cells
 * @returns {(number|null)[][]}
 */
export function clearCells(board, cells) {
  if (!Array.isArray(cells)) {
    throw new TypeError('clearCells: cells must be an array of {row, col}');
  }
  for (const coord of cells) {
    assertCoord(board, coord, 'clearCells');
  }
  for (const coord of cells) {
    board[coord.row][coord.col] = null;
  }
  return board;
}

/**
 * Collapse and refill a board in place, column by column:
 *   • non-null tiles in each column fall to the bottom preserving their
 *     top-to-bottom order (encoded special tile codes are preserved verbatim);
 *   • every hole left at the top is filled with a fresh random PLAIN tile
 *     (0..types-1, default TILE_TYPES = 6) drawn from the RNG.
 * Columns with no holes are left completely untouched.
 *
 * Randomness order (deterministic for a given seed): columns left to right;
 * within a column the top-most hole is generated first, down to the last hole.
 * The RNG is consumed only for new tiles.
 *
 * @param {(number|null)[][]} board mutated in place
 * @param {(() => number)|{rng?: () => number, types?: number}} [rngOrOptions]
 * @returns {{
 *   board: (number|null)[][],
 *   movements: {col: number, value: number, fromRow: number, toRow: number}[],
 *   spawns: {col: number, row: number, value: number}[]
 * }}
 *   `movements` lists only existing tiles that actually changed row, ordered
 *   by column then original row. `spawns` lists every new top tile, ordered by
 *   column then row (top to bottom). `board` is the same mutated reference.
 */
export function applyGravity(board, rngOrOptions) {
  const options = asOptions(rngOrOptions);
  const rng = resolveRng(options);
  const types = options.types ?? TILE_TYPES;
  assertPositiveInt(types, 'types');

  const { rows, cols } = boardDims(board);
  const movements = [];
  const spawns = [];

  for (let c = 0; c < cols; c++) {
    const survivors = [];
    for (let r = 0; r < rows; r++) {
      const v = board[r][c];
      if (v !== null && v !== undefined) survivors.push({ value: v, fromRow: r });
    }
    const holes = rows - survivors.length;
    if (holes === 0) continue; // untouched column

    for (let i = 0; i < survivors.length; i++) {
      const { value, fromRow } = survivors[i];
      const toRow = holes + i;
      board[toRow][c] = value;
      if (toRow !== fromRow) movements.push({ col: c, value, fromRow, toRow });
    }
    for (let r = 0; r < holes; r++) {
      const value = randomInt(rng, types);
      board[r][c] = value;
      spawns.push({ col: c, row: r, value });
    }
  }

  return { board, movements, spawns };
}

/**
 * Reshuffle a board in place until it has NO matches and at least one legal
 * move, preserving its dimensions. Returns the same board.
 *
 * Strategy: repeatedly permute the existing tile values (preserves the tile
 * multiset) until the arrangement is stable; if that fails (e.g. all tiles the
 * same value, or holes present) fall back to a freshly generated playable
 * board of the same size, filling every cell with values in 0..types-1.
 *
 * @param {(number|null)[][]} board mutated in place
 * @param {(() => number)|{rng?: () => number, types?: number}} [rngOrOptions]
 * @returns {(number|null)[][]}
 */
export function shuffleBoard(board, rngOrOptions) {
  const options = asOptions(rngOrOptions);
  const rng = resolveRng(options);
  const types = options.types ?? TILE_TYPES;
  assertPositiveInt(types, 'types');

  const { rows, cols } = boardDims(board);
  if (rows === 0 || cols === 0) return board;

  const values = [];
  let hasHoles = false;
  let maxPlain = -1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = board[r][c];
      if (v === null || v === undefined) {
        hasHoles = true;
      } else {
        values.push(v);
        // Special codes are not plain palette indices; ignore them here so the
        // fallback fresh board uses the normal plain 0..types-1 palette.
        if (!isSpecial(v) && v > maxPlain) maxPlain = v;
      }
    }
  }

  if (!hasHoles) {
    for (let attempt = 0; attempt < MAX_SHUFFLE_ATTEMPTS; attempt++) {
      const candidate = shuffleArray(rng, values);
      let i = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) board[r][c] = candidate[i++];
      }
      if (findMatches(board).length === 0 && findSquares(board).length === 0 && hasValidMove(board)) {
        return board;
      }
    }
  }

  // Fallback: fresh playable board with the same dimensions. Keep the existing
  // max plain value within range in case the input used a wider palette than `types`.
  const freshTypes = Math.max(types, maxPlain + 1);
  const fresh = createBoard({ rng, rows, cols, types: freshTypes });
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) board[r][c] = fresh[r][c];
  }
  return board;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Score a set of match runs for one cascade step.
 *
 *   score = (uniqueCells * 30 + sum(runBonus)) * cascade
 *
 * • Base: 30 per UNIQUE cell across all runs (intersections count once), so a
 *   plain 3-run at cascade 1 = 90.
 * • Run bonus: every tile beyond the first 3 in a run adds 20, applied per run
 *   (4-run +20, 5-run +40, 6-run +60, ...). Bonuses are preserved even when
 *   runs intersect because each run earns its own bonus; only base cells de-dupe.
 * • Cascade multiplier: cascade 1 = ×1, cascade 2 = ×2, ...; values below 1
 *   (or non-numbers) are treated as 1.
 *
 * @param {{orientation?: string, length?: number, cells: {row: number, col: number}[]}[]} runs
 *   Runs as returned by findMatches (any objects with a `cells` array work).
 * @param {number} [cascade=1] 1-based cascade depth
 * @returns {number} integer score for this step
 */
export function scoreRuns(runs, cascade = 1) {
  if (!Array.isArray(runs) || runs.length === 0) return 0;
  const multiplier = typeof cascade === 'number' && cascade >= 1 ? cascade : 1;

  const unique = new Map();
  let bonus = 0;
  for (const run of runs) {
    if (!run || !Array.isArray(run.cells)) continue;
    for (const cell of run.cells) {
      unique.set(`${cell.row},${cell.col}`, cell);
    }
    if (run.cells.length > 3) {
      bonus += (run.cells.length - 3) * RUN_BONUS_PER_EXTRA;
    }
  }
  if (unique.size === 0) return 0;
  return (unique.size * BASE_CELL_SCORE + bonus) * multiplier;
}
