// Test helpers for Teste Crush logic tests.
// Pure JS, no DOM. Boards are always 2D arrays: board[row][col] = tile value
// (0..5) or null for an empty cell after clearing.

import { mulberry32 } from '../js/rng.js';
import { findMatches, hasValidMove, matchedCells } from '../js/engine.js';

/**
 * Seeded RNG helper: rngFor(seed) -> deterministic function returning [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function rngFor(seed) {
  return mulberry32(seed);
}

/**
 * Build a board from compact row strings. Each character is one cell:
 *   '0'..'9' -> numeric tile value
 *   '.' or '_' or ' ' -> null (hole)
 * Example: boardFrom(['012', '1.2', '201'])
 * @param {string[]} rows
 * @returns {(number|null)[][]}
 */
export function boardFrom(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('boardFrom expects a non-empty array of row strings');
  }
  const width = rows[0].replace(/[ _]/g, '').length;
  return rows.map((raw, r) => {
    const chars = raw.replace(/[ _]/g, '').split('');
    if (chars.length !== width) {
      throw new Error(`boardFrom: row ${r} has length ${chars.length}, expected ${width}`);
    }
    return chars.map((ch, c) => {
      if (ch === '.') return null;
      if (ch >= '0' && ch <= '9') return Number(ch);
      throw new Error(`boardFrom: unexpected character "${ch}" at row ${r}, col ${c}`);
    });
  });
}

/**
 * Deep-copy a board so tests can assert on a snapshot.
 * @param {(number|null)[][]} board
 * @returns {(number|null)[][]}
 */
export function cloneBoard(board) {
  return board.map((row) => row.slice());
}

/**
 * Render a board back to compact row strings ('.' for null). Useful for
 * readable assertion failure messages.
 * @param {(number|null)[][]} board
 * @returns {string[]}
 */
export function boardToRows(board) {
  return board.map((row) => row.map((v) => (v === null || v === undefined ? '.' : String(v))).join(''));
}

/**
 * Count how many times each tile value appears on a board.
 * @param {(number|null)[][]} board
 * @returns {Map<number, number>}
 */
export function countValues(board) {
  const counts = new Map();
  for (const row of board) {
    for (const v of row) {
      if (v === null || v === undefined) continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * A board is "stable" when it has no pending matches and at least one legal move.
 * @param {(number|null)[][]} board
 * @returns {boolean}
 */
export function isStableBoard(board) {
  return findMatches(board).length === 0 && hasValidMove(board);
}

/**
 * Row-major sorted copy of a list of {row, col} cells.
 * @param {{row: number, col: number}[]} cells
 * @returns {{row: number, col: number}[]}
 */
export function rowMajor(cells) {
  return cells.slice().sort((a, b) => a.row - b.row || a.col - b.col);
}

/**
 * Convenience check that matchedCells(board) agrees with findMatches(board).
 * @param {(number|null)[][]} board
 * @returns {boolean}
 */
export function matchedCellsAgree(board) {
  const fromRuns = rowMajor(findMatches(board).flatMap((run) => run.cells));
  const deduped = fromRuns.filter(
    (cell, i) => i === 0 || cell.row !== fromRuns[i - 1].row || cell.col !== fromRuns[i - 1].col,
  );
  const actual = matchedCells(board);
  if (actual.length !== deduped.length) return false;
  return actual.every((cell, i) => cell.row === deduped[i].row && cell.col === deduped[i].col);
}

// ---- Hand-verified fixtures (see tests/engine.test.mjs) --------------------

/** 8x8 diagonal Latin board with values 0..2: no matches, no legal moves. */
export const DEAD_BOARD_ROWS = [
  '01201201',
  '12012012',
  '20120120',
  '01201201',
  '12012012',
  '20120120',
  '01201201',
  '12012012',
];

/** @returns {(number|null)[][]} */
export function deadBoard() {
  return boardFrom(DEAD_BOARD_ROWS);
}

/**
 * 5x6 board, no pending matches, exactly two legal moves:
 *   a=(row 0,col 2) <-> (row 1,col 2)   and   a=(row 1,col 1) <-> (row 1,col 2)
 */
export const TWO_MOVE_BOARD_ROWS = [
  '032301',
  '123012',
  '230123',
  '301230',
  '012301',
];

/** @returns {(number|null)[][]} */
export function twoMoveBoard() {
  return boardFrom(TWO_MOVE_BOARD_ROWS);
}

/** 4x4 board, no matches; swap (0,2)<->(0,3) makes a horizontal match. */
export const HORIZONTAL_SWAP_ROWS = [
  '0030',
  '1231',
  '2312',
  '3123',
];

/** @returns {(number|null)[][]} */
export function horizontalSwapBoard() {
  return boardFrom(HORIZONTAL_SWAP_ROWS);
}

/** 4x4 board, no matches; swap (2,0)<->(3,0) makes a vertical match. */
export const VERTICAL_SWAP_ROWS = [
  '0123',
  '0231',
  '3012',
  '0321',
];

/** @returns {(number|null)[][]} */
export function verticalSwapBoard() {
  return boardFrom(VERTICAL_SWAP_ROWS);
}

/** 5x4 board with holes in every column, used for gravity tests. */
export const GRAVITY_ROWS = [
  '0.12',
  '.4.3',
  '1.0.',
  '.21.',
  '2.3.',
];

/** @returns {(number|null)[][]} */
export function gravityBoard() {
  return boardFrom(GRAVITY_ROWS);
}
