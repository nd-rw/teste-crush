// Unit tests for js/rng.js + js/engine.js (Phase A).
// Run with: node --test tests/engine.test.mjs
//
// Coordinates are always { row, col }, zero-based, row 0 = top, col 0 = left.
// Boards are 2D arrays: board[row][col] = tile value (0..5) or null (hole).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  createBoard,
  findMatches,
  matchedCells,
  areAdjacent,
  swapCells,
  canSwap,
  validMoves,
  hasValidMove,
  clearCells,
  applyGravity,
  shuffleBoard,
  scoreRuns,
} from '../js/engine.js';

import {
  mulberry32,
  randomInt,
  randomChoice,
  shuffleArray,
  resolveRng,
} from '../js/rng.js';

import {
  rngFor,
  boardFrom,
  cloneBoard,
  boardToRows,
  countValues,
  isStableBoard,
  rowMajor,
  matchedCellsAgree,
  deadBoard,
  DEAD_BOARD_ROWS,
  twoMoveBoard,
  TWO_MOVE_BOARD_ROWS,
  horizontalSwapBoard,
  verticalSwapBoard,
  gravityBoard,
  GRAVITY_ROWS,
} from './helpers.mjs';

// ---------- local helpers ---------------------------------------------------

const cell = (row, col) => ({ row, col });

const run = (orientation, cells) => ({ orientation, length: cells.length, cells });

/** Canonical unordered representation of a move pair for Set comparisons. */
function moveKey(move) {
  const a = `${move.a.row},${move.a.col}`;
  const b = `${move.b.row},${move.b.col}`;
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function moveSet(moves) {
  return new Set(moves.map(moveKey));
}

/** Assert every cell holds an integer tile value in 0..types-1. */
function assertTileValues(board, types = 6) {
  assert.ok(Array.isArray(board) && board.length > 0, 'board is a non-empty array');
  for (let r = 0; r < board.length; r++) {
    assert.ok(Array.isArray(board[r]), `row ${r} is an array`);
    for (let c = 0; c < board[r].length; c++) {
      const v = board[r][c];
      assert.ok(
        Number.isInteger(v) && v >= 0 && v < types,
        `board[${r}][${c}] = ${JSON.stringify(v)} should be an integer in 0..${types - 1}`,
      );
    }
  }
}

// ============================================================================
// createBoard
// ============================================================================

describe('createBoard', () => {
  test('defaults to an 8x8 board of integers in 0..5 with no matches and a legal move (64 seeds)', () => {
    for (let seed = 1; seed <= 64; seed++) {
      const board = createBoard(rngFor(seed));
      assert.equal(board.length, 8, `seed ${seed}: 8 rows`);
      for (const row of board) assert.equal(row.length, 8, `seed ${seed}: 8 cols`);
      assertTileValues(board, 6);
      assert.deepEqual(findMatches(board), [], `seed ${seed}: no initial matches`);
      assert.equal(hasValidMove(board), true, `seed ${seed}: has a legal move`);
    }
  });

  test('is deterministic for the same seed', () => {
    for (const seed of [1, 7, 42, 1234, 99999, 0, 4294967295]) {
      const a = createBoard(rngFor(seed));
      const b = createBoard(rngFor(seed));
      assert.deepEqual(a, b, `seed ${seed} reproduces the same board`);
    }
  });

  test('returns fresh boards that do not share rows', () => {
    const a = createBoard(rngFor(42));
    const b = createBoard(rngFor(42));
    const snapshot = cloneBoard(b);
    a[0][0] = (a[0][0] + 1) % 6;
    assert.deepEqual(b, snapshot);
  });

  test('different seeds produce different boards', () => {
    const serialized = new Set();
    for (let seed = 1; seed <= 12; seed++) {
      serialized.add(boardToRows(createBoard(rngFor(seed))).join('/'));
    }
    assert.ok(serialized.size >= 11, `expected varied boards, got ${serialized.size} distinct out of 12`);
  });

  test('supports options ({rows, cols, types}) as second argument', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const board = createBoard(rngFor(seed), { rows: 6, cols: 7, types: 4 });
      assert.equal(board.length, 6);
      for (const row of board) assert.equal(row.length, 7);
      assertTileValues(board, 4);
      assert.deepEqual(findMatches(board), []);
      assert.equal(hasValidMove(board), true);
    }
  });

  test('supports a single options object including rng', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const board = createBoard({ rng: rngFor(seed), rows: 5, cols: 9, types: 5 });
      assert.equal(board.length, 5);
      for (const row of board) assert.equal(row.length, 9);
      assertTileValues(board, 5);
      assert.deepEqual(findMatches(board), []);
      assert.equal(hasValidMove(board), true);
    }
  });

  test('works with the default (unseeded) RNG and still returns a playable board', () => {
    const board = createBoard();
    assert.equal(board.length, 8);
    for (const row of board) assert.equal(row.length, 8);
    assertTileValues(board, 6);
    assert.deepEqual(findMatches(board), []);
    assert.equal(hasValidMove(board), true);
  });
});

// ============================================================================
// findMatches
// ============================================================================

describe('findMatches', () => {
  test('returns an empty list when there are no runs of 3+', () => {
    const board = boardFrom([
      '01201',
      '12010',
      '20123',
      '01230',
    ]);
    assert.deepEqual(findMatches(board), []);
  });

  test('does not count diagonals', () => {
    const board = boardFrom([
      '0121',
      '2012',
      '1201',
      '2120',
    ]);
    assert.deepEqual(findMatches(board), []);
  });

  test('finds a single horizontal run of 3', () => {
    const board = boardFrom([
      '01201',
      '11120',
      '20102',
      '02010',
    ]);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(1, 0), cell(1, 1), cell(1, 2)]),
    ]);
  });

  test('finds a single vertical run of 4', () => {
    const board = boardFrom([
      '01320',
      '12301',
      '01320',
      '20312',
      '12010',
    ]);
    assert.deepEqual(findMatches(board), [
      run('v', [cell(0, 2), cell(1, 2), cell(2, 2), cell(3, 2)]),
    ]);
  });

  test('finds a horizontal run of 5 as one run', () => {
    const board = boardFrom([
      '01031',
      '22222',
      '10130',
      '03013',
    ]);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(1, 0), cell(1, 1), cell(1, 2), cell(1, 3), cell(1, 4)]),
    ]);
  });

  test('finds a horizontal run of 6 as one run', () => {
    const board = boardFrom([
      '010210',
      '333333',
      '102101',
      '031032',
    ]);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(1, 0), cell(1, 1), cell(1, 2), cell(1, 3), cell(1, 4), cell(1, 5)]),
    ]);
  });

  test('finds multiple disjoint runs (horizontal and vertical)', () => {
    const board = boardFrom([
      '000123',
      '120401',
      '012412',
      '201420',
      '123031',
      '312555',
    ]);
    assert.equal(matchedCellsAgree(board), true);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(0, 0), cell(0, 1), cell(0, 2)]),
      run('h', [cell(5, 3), cell(5, 4), cell(5, 5)]),
      run('v', [cell(1, 3), cell(2, 3), cell(3, 3)]),
    ]);
  });

  test('reports an L shape as two separate runs sharing a corner cell', () => {
    const board = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(2, 2), cell(2, 3), cell(2, 4)]),
      run('v', [cell(2, 2), cell(3, 2), cell(4, 2)]),
    ]);
    // Both runs include the shared corner cell (horizontal lists left→right,
    // vertical lists top→bottom).
    const [h, v] = findMatches(board);
    assert.deepEqual(h.cells[0], cell(2, 2));
    assert.deepEqual(v.cells[0], cell(2, 2));
  });

  test('reports a T shape as two separate runs sharing the stem cell', () => {
    const board = boardFrom([
      '01230',
      '14442',
      '20413',
      '31420',
      '02131',
    ]);
    assert.deepEqual(findMatches(board), [
      run('h', [cell(1, 1), cell(1, 2), cell(1, 3)]),
      run('v', [cell(1, 2), cell(2, 2), cell(3, 2)]),
    ]);
  });

  test('null holes break potential runs', () => {
    const board = boardFrom([
      '00.0',
      '1201',
      '2312',
      '0130',
    ]);
    assert.deepEqual(findMatches(board), []);
  });

  test('does not mutate the board', () => {
    const board = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    const snapshot = cloneBoard(board);
    findMatches(board);
    assert.deepEqual(board, snapshot);
  });
});

// ============================================================================
// matchedCells
// ============================================================================

describe('matchedCells', () => {
  test('returns [] when there are no matches', () => {
    assert.deepEqual(matchedCells(deadBoard()), []);
  });

  test('de-duplicates L intersection and returns cells sorted row-major', () => {
    const board = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    assert.deepEqual(matchedCells(board), [
      cell(2, 2),
      cell(2, 3),
      cell(2, 4),
      cell(3, 2),
      cell(4, 2),
    ]);
    assert.equal(matchedCellsAgree(board), true);
  });

  test('de-duplicates T intersection and returns cells sorted row-major', () => {
    const board = boardFrom([
      '01230',
      '14442',
      '20413',
      '31420',
      '02131',
    ]);
    assert.deepEqual(matchedCells(board), [
      cell(1, 1),
      cell(1, 2),
      cell(1, 3),
      cell(2, 2),
      cell(3, 2),
    ]);
  });

  test('sorts cells from multiple disjoint runs row-major', () => {
    const board = boardFrom([
      '000123',
      '120401',
      '012412',
      '201420',
      '123031',
      '312555',
    ]);
    assert.deepEqual(matchedCells(board), [
      cell(0, 0),
      cell(0, 1),
      cell(0, 2),
      cell(1, 3),
      cell(2, 3),
      cell(3, 3),
      cell(5, 3),
      cell(5, 4),
      cell(5, 5),
    ]);
    assert.equal(matchedCellsAgree(board), true);
  });

  test('handles runs of 4 and 5', () => {
    const four = boardFrom([
      '01320',
      '12301',
      '01320',
      '20312',
      '12010',
    ]);
    assert.deepEqual(matchedCells(four), [cell(0, 2), cell(1, 2), cell(2, 2), cell(3, 2)]);

    const five = boardFrom([
      '01031',
      '22222',
      '10130',
      '03013',
    ]);
    assert.deepEqual(matchedCells(five), [
      cell(1, 0),
      cell(1, 1),
      cell(1, 2),
      cell(1, 3),
      cell(1, 4),
    ]);
  });
});

// ============================================================================
// areAdjacent
// ============================================================================

describe('areAdjacent', () => {
  test('true for orthogonal neighbours in all four directions', () => {
    const center = cell(3, 3);
    assert.equal(areAdjacent(center, cell(2, 3)), true); // up
    assert.equal(areAdjacent(center, cell(4, 3)), true); // down
    assert.equal(areAdjacent(center, cell(3, 2)), true); // left
    assert.equal(areAdjacent(center, cell(3, 4)), true); // right
    // symmetric
    assert.equal(areAdjacent(cell(0, 0), cell(0, 1)), true);
    assert.equal(areAdjacent(cell(7, 7), cell(6, 7)), true);
  });

  test('false for the same cell, diagonals and distant cells', () => {
    assert.equal(areAdjacent(cell(2, 2), cell(2, 2)), false);
    assert.equal(areAdjacent(cell(2, 2), cell(3, 3)), false);
    assert.equal(areAdjacent(cell(2, 2), cell(1, 1)), false);
    assert.equal(areAdjacent(cell(2, 2), cell(1, 3)), false);
    assert.equal(areAdjacent(cell(2, 2), cell(2, 4)), false);
    assert.equal(areAdjacent(cell(2, 2), cell(0, 2)), false);
  });
});

// ============================================================================
// swapCells
// ============================================================================

describe('swapCells', () => {
  test('swaps two adjacent cells in place and returns the same board', () => {
    const board = boardFrom([
      '0123',
      '1230',
      '2301',
      '3012',
    ]);
    const returned = swapCells(board, cell(0, 0), cell(0, 1));
    assert.equal(returned, board);
    assert.deepEqual(board, boardFrom([
      '1023',
      '1230',
      '2301',
      '3012',
    ]));
  });

  test('swaps a vertical pair and leaves every other cell untouched', () => {
    const board = boardFrom([
      '0123',
      '1230',
      '2301',
      '3012',
    ]);
    swapCells(board, cell(1, 2), cell(2, 2));
    assert.deepEqual(board, boardFrom([
      '0123',
      '1200',
      '2331',
      '3012',
    ]));
  });

  test('throws RangeError for out-of-bounds coordinates', () => {
    const board = boardFrom(['012', '120', '201']);
    assert.throws(() => swapCells(board, cell(0, 0), cell(0, 3)), RangeError);
    assert.throws(() => swapCells(board, cell(-1, 0), cell(0, 0)), RangeError);
    assert.throws(() => swapCells(board, cell(0, 0), cell(3, 0)), RangeError);
    assert.deepEqual(board, boardFrom(['012', '120', '201']));
  });

  test('does not mutate when the cells are the same', () => {
    const board = boardFrom(['012', '120', '201']);
    swapCells(board, cell(1, 1), cell(1, 1));
    assert.deepEqual(board, boardFrom(['012', '120', '201']));
  });
});

// ============================================================================
// canSwap
// ============================================================================

describe('canSwap', () => {
  test('true when swapping makes a horizontal match, without mutating the board', () => {
    const board = horizontalSwapBoard();
    const snapshot = cloneBoard(board);

    assert.equal(canSwap(board, cell(0, 2), cell(0, 3)), true);
    // symmetric argument order
    assert.equal(canSwap(board, cell(0, 3), cell(0, 2)), true);

    assert.deepEqual(board, snapshot, 'canSwap must not mutate the board');
  });

  test('true when swapping makes a vertical match, without mutating the board', () => {
    const board = verticalSwapBoard();
    const snapshot = cloneBoard(board);

    assert.equal(canSwap(board, cell(2, 0), cell(3, 0)), true);
    assert.equal(canSwap(board, cell(3, 0), cell(2, 0)), true);

    assert.deepEqual(board, snapshot, 'canSwap must not mutate the board');
  });

  test('false for adjacent swaps that create no match, without mutating the board', () => {
    const board = horizontalSwapBoard();
    const snapshot = cloneBoard(board);

    // Swapping 1 and 2 in row 1 creates no run.
    assert.equal(canSwap(board, cell(1, 0), cell(1, 1)), false);
    assert.equal(canSwap(board, cell(1, 1), cell(1, 0)), false);
    // Swapping equal tiles never changes the board.
    assert.equal(canSwap(board, cell(0, 0), cell(0, 1)), false);

    assert.deepEqual(board, snapshot);
  });

  test('false for non-adjacent, diagonal, same-cell and out-of-bounds coordinates', () => {
    const board = horizontalSwapBoard();
    const snapshot = cloneBoard(board);

    assert.equal(canSwap(board, cell(0, 2), cell(2, 2)), false);
    assert.equal(canSwap(board, cell(0, 2), cell(1, 3)), false);
    assert.equal(canSwap(board, cell(0, 2), cell(0, 2)), false);
    assert.equal(canSwap(board, cell(0, 2), cell(0, 4)), false);
    assert.equal(canSwap(board, cell(0, 2), cell(-1, 2)), false);
    assert.equal(canSwap(board, cell(0, 2), cell(97, 2)), false);
    assert.equal(canSwap(board, cell(9, 9), cell(9, 10)), false);

    assert.deepEqual(board, snapshot);
  });

  test('legal targets are found and illegal neighbours are rejected on the small fixtures', () => {
    assert.equal(canSwap(horizontalSwapBoard(), cell(0, 2), cell(0, 3)), true);
    assert.equal(canSwap(horizontalSwapBoard(), cell(2, 1), cell(2, 2)), true);
    assert.equal(canSwap(horizontalSwapBoard(), cell(0, 1), cell(0, 2)), false);

    assert.equal(canSwap(verticalSwapBoard(), cell(2, 0), cell(3, 0)), true);
    assert.equal(canSwap(verticalSwapBoard(), cell(1, 0), cell(2, 0)), false);
  });
});

// ============================================================================
// validMoves / hasValidMove
// ============================================================================

describe('validMoves / hasValidMove', () => {
  test('finds the exact two legal moves on the hand-crafted 5x6 board', () => {
    const board = twoMoveBoard();
    const snapshot = cloneBoard(board);

    const moves = validMoves(board);
    assert.equal(moves.length, 2);
    assert.deepEqual(
      moveSet(moves),
      moveSet([
        { a: cell(0, 2), b: cell(1, 2) },
        { a: cell(1, 1), b: cell(1, 2) },
      ]),
    );

    for (const move of moves) {
      assert.equal(areAdjacent(move.a, move.b), true);
      assert.deepEqual(Object.keys(move).sort(), ['a', 'b']);
      assert.deepEqual(Object.keys(move.a).sort(), ['col', 'row']);
      assert.deepEqual(Object.keys(move.b).sort(), ['col', 'row']);
    }
    assert.equal(hasValidMove(board), true);
    assert.deepEqual(board, snapshot, 'validMoves and hasValidMove must not mutate the board');
  });

  test('reports each legal pair once (no reversed duplicates)', () => {
    const board = twoMoveBoard();
    const moves = validMoves(board);
    assert.equal(moveSet(moves).size, moves.length);
  });

  test('validMoves agrees with canSwap on every adjacent pair of a seeded board', () => {
    const board = createBoard(rngFor(2024));
    const legal = moveSet(validMoves(board));
    let legalCount = 0;

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const r2 = r + dr;
          const c2 = c + dc;
          if (r2 >= 8 || c2 >= 8) continue;
          const a = cell(r, c);
          const b = cell(r2, c2);
          const key = moveKey({ a, b });
          const expected = canSwap(board, a, b);
          assert.equal(legal.has(key), expected, `canSwap and validMoves disagree at ${key}`);
          if (expected) legalCount++;
        }
      }
    }
    assert.equal(legal.size, legalCount);
    assert.ok(legalCount >= 1);
  });

  test('dead board has 0 legal moves', () => {
    const board = deadBoard();
    assert.deepEqual(findMatches(board), [], 'fixture is match-free');
    assert.equal(hasValidMove(board), false);
    assert.deepEqual(validMoves(board), []);
    // Spot-check every adjacent pair really is illegal.
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (c + 1 < 8) assert.equal(canSwap(board, cell(r, c), cell(r, c + 1)), false);
        if (r + 1 < 8) assert.equal(canSwap(board, cell(r, c), cell(r + 1, c)), false);
      }
    }
  });

  test('works on non-square boards', () => {
    const board = boardFrom(TWO_MOVE_BOARD_ROWS);
    assert.equal(board.length, 5);
    // Same 5x6 fixture: validMoves works on non-square dimensions.
    assert.deepEqual(
      moveSet(validMoves(board)),
      moveSet([
        { a: cell(0, 2), b: cell(1, 2) },
        { a: cell(1, 1), b: cell(1, 2) },
      ]),
    );

    // A 7x4 board (taller than wide) built by rotating the idea: single move.
    const tall = boardFrom([
      '0223',
      '1230',
      '2301',
      '3012',
      '0123',
      '1230',
      '2301',
    ]);
    assert.deepEqual(
      moveSet(validMoves(tall)),
      moveSet([{ a: cell(2, 0), b: cell(2, 1) }]),
    );
  });
});

// ============================================================================
// clearCells
// ============================================================================

describe('clearCells', () => {
  test('sets the listed cells to null and returns the same board', () => {
    const board = boardFrom([
      '0123',
      '1230',
      '2301',
      '3012',
    ]);
    const returned = clearCells(board, [cell(1, 0), cell(1, 1), cell(1, 2)]);
    assert.equal(returned, board);
    assert.deepEqual(board, boardFrom([
      '0123',
      '...0',
      '2301',
      '3012',
    ]));
  });

  test('tolerates duplicate cells', () => {
    const board = boardFrom([
      '0123',
      '1230',
      '2301',
      '3012',
    ]);
    clearCells(board, [cell(2, 2), cell(0, 1), cell(2, 2), cell(0, 1)]);
    assert.deepEqual(board, boardFrom([
      '0.23',
      '1230',
      '23.1',
      '3012',
    ]));
  });

  test('de-duplicates via matchedCells so an L intersection clears cleanly', () => {
    const board = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    clearCells(board, matchedCells(board));
    assert.deepEqual(board, boardFrom([
      '01234',
      '12340',
      '34...',
      '40.12',
      '01.23',
    ]));
  });

  test('accepts an empty list as a no-op and ignores null-already cells', () => {
    const board = boardFrom([
      '0.23',
      '1230',
      '2301',
      '3012',
    ]);
    const snapshot = cloneBoard(board);
    clearCells(board, []);
    clearCells(board, [cell(0, 1)]);
    assert.deepEqual(board, snapshot);
  });

  test('throws RangeError for out-of-bounds cells', () => {
    const board = boardFrom(['012', '120', '201']);
    assert.throws(() => clearCells(board, [cell(3, 0)]), RangeError);
    assert.throws(() => clearCells(board, [cell(0, -1)]), RangeError);
    assert.deepEqual(board, boardFrom(['012', '120', '201']));
  });
});

// ============================================================================
// applyGravity
// ============================================================================

describe('applyGravity', () => {
  test('collapses every column preserving order, refills the top and leaves no nulls', () => {
    const board = gravityBoard();
    const result = applyGravity(board, rngFor(7));

    assert.equal(result.board, board, 'returns the same (mutated) board');
    assert.equal(board.length, 5);
    for (const row of board) assert.equal(row.length, 4);
    assertTileValues(board, 6);

    // Survivors land at the bottom of each column, in their original order.
    // col 0: [0,1,2] -> rows 2,3,4
    assert.equal(board[2][0], 0);
    assert.equal(board[3][0], 1);
    assert.equal(board[4][0], 2);
    // col 1: [4,2] -> rows 3,4
    assert.equal(board[3][1], 4);
    assert.equal(board[4][1], 2);
    // col 2: [1,0,1,3] -> rows 1..4
    assert.deepEqual([board[1][2], board[2][2], board[3][2], board[4][2]], [1, 0, 1, 3]);
    // col 3: [2,3] -> rows 3,4
    assert.equal(board[3][3], 2);
    assert.equal(board[4][3], 3);
  });

  test('reports exact movement details for survivors that moved', () => {
    const board = gravityBoard();
    const { movements } = applyGravity(board, rngFor(7));

    assert.deepEqual(movements, [
      { col: 0, value: 0, fromRow: 0, toRow: 2 },
      { col: 0, value: 1, fromRow: 2, toRow: 3 },
      { col: 1, value: 4, fromRow: 1, toRow: 3 },
      { col: 1, value: 2, fromRow: 3, toRow: 4 },
      { col: 2, value: 1, fromRow: 0, toRow: 1 },
      { col: 3, value: 2, fromRow: 0, toRow: 3 },
      { col: 3, value: 3, fromRow: 1, toRow: 4 },
    ]);
  });

  test('reports exactly the new spawns at the top holes, matching the board values', () => {
    const board = gravityBoard();
    const { spawns } = applyGravity(board, rngFor(7));

    // Spawn order is column ascending, then row (top to bottom).
    assert.deepEqual(
      spawns.map((s) => [s.col, s.row]),
      [
        [0, 0], [0, 1],
        [1, 0], [1, 1], [1, 2],
        [2, 0],
        [3, 0], [3, 1], [3, 2],
      ],
    );
    for (const spawn of spawns) {
      assert.deepEqual(Object.keys(spawn).sort(), ['col', 'row', 'value']);
      assert.ok(Number.isInteger(spawn.value) && spawn.value >= 0 && spawn.value <= 5);
      assert.equal(board[spawn.row][spawn.col], spawn.value);
    }
    // Exactly 9 holes existed in the fixture.
    assert.equal(spawns.length, 9);
  });

  test('moving entries never include tiles that stayed put', () => {
    const board = gravityBoard();
    const { movements } = applyGravity(board, rngFor(3));
    for (const m of movements) {
      assert.deepEqual(Object.keys(m).sort(), ['col', 'fromRow', 'toRow', 'value']);
      assert.ok(m.toRow > m.fromRow, 'collapsed tiles only move downward');
    }
    // Survivor that did not move: value 2 at col 0 row 4, value 0 at col 2 row 2, etc.
    assert.equal(movements.some((m) => m.col === 0 && m.fromRow === 4), false);
    assert.equal(movements.some((m) => m.col === 2 && m.fromRow === 2), false);
    assert.equal(movements.some((m) => m.col === 2 && m.fromRow === 3), false);
    assert.equal(movements.some((m) => m.col === 2 && m.fromRow === 4), false);
  });

  test('is deterministic for the same seed and varies across seeds', () => {
    const first = gravityBoard();
    const second = gravityBoard();
    const r1 = applyGravity(first, rngFor(123));
    const r2 = applyGravity(second, rngFor(123));
    assert.deepEqual(first, second);
    assert.deepEqual(r1.movements, r2.movements);
    assert.deepEqual(r1.spawns, r2.spawns);

    const spawnSequences = new Set();
    for (let seed = 1; seed <= 10; seed++) {
      const b = gravityBoard();
      const { spawns } = applyGravity(b, rngFor(seed));
      spawnSequences.add(spawns.map((s) => s.value).join(','));
    }
    assert.ok(spawnSequences.size >= 2, 'different seeds should produce different refills');
  });

  test('leaves fully occupied columns untouched with no moves or spawns for them', () => {
    const board = boardFrom([
      '.0..',
      '.1..',
      '220.',
      '.3.1',
      '.4..',
    ]);
    const beforeCol1 = board.map((row) => row[1]);
    const { movements, spawns } = applyGravity(board, rngFor(55));

    assert.deepEqual(board.map((row) => row[1]), beforeCol1, 'full column keeps values/positions');
    assert.equal(movements.some((m) => m.col === 1), false);
    assert.equal(spawns.some((s) => s.col === 1), false);

    // col 0 survivors: [2] at row 2 -> row 4
    assert.equal(board[4][0], 2);
    // col 2 survivors: [0] at row 2 -> row 4
    assert.equal(board[4][2], 0);
    // col 3 survivors: [1] at row 3 -> row 4
    assert.equal(board[4][3], 1);
    for (const row of board) {
      assert.equal(row.length, 4);
      for (const v of row) assert.ok(Number.isInteger(v) && v >= 0 && v <= 5);
    }
  });

  test('a fully occupied board is unchanged and reports no movements or spawns', () => {
    const board = deadBoard();
    const snapshot = cloneBoard(board);
    const { movements, spawns } = applyGravity(board, rngFor(9));
    assert.deepEqual(movements, []);
    assert.deepEqual(spawns, []);
    assert.deepEqual(board, snapshot);
  });

  test('integrates with clearCells: a cleared L shape refills completely', () => {
    const board = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    clearCells(board, matchedCells(board));
    // Before gravity: 5 holes in columns 2,3,4.
    const { spawns, movements } = applyGravity(board, rngFor(77));
    assert.equal(spawns.length, 5);
    assert.equal(board.length, 5);
    for (const row of board) {
      assert.equal(row.length, 5);
      for (const v of row) assert.ok(Number.isInteger(v) && v >= 0 && v <= 5);
    }
    // Column 2 survivors were [2 at row0, 3 at row1] -> rows 3,4.
    assert.equal(board[3][2], 2);
    assert.equal(board[4][2], 3);
    assert.ok(movements.some((m) => m.col === 2 && m.fromRow === 0 && m.toRow === 3 && m.value === 2));
    assert.ok(movements.some((m) => m.col === 2 && m.fromRow === 1 && m.toRow === 4 && m.value === 3));
    // Columns 0 and 1 were untouched.
    assert.deepEqual([board[0][0], board[1][0], board[2][0], board[3][0], board[4][0]], [0, 1, 3, 4, 0]);
    assert.deepEqual([board[0][1], board[1][1], board[2][1], board[3][1], board[4][1]], [1, 2, 4, 0, 1]);
  });

  test('supports {rng} options form', () => {
    const a = gravityBoard();
    const b = gravityBoard();
    applyGravity(a, { rng: rngFor(31) });
    applyGravity(b, rngFor(31));
    assert.deepEqual(a, b);
  });
});

// ============================================================================
// shuffleBoard
// ============================================================================

describe('shuffleBoard', () => {
  test('returns a same-size board with no matches and a legal move across 30 seeds', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const board = createBoard(rngFor(seed));
      const before = countValues(board);

      const returned = shuffleBoard(board, rngFor(seed * 97));

      assert.equal(returned, board, 'shuffleBoard mutates and returns the board');
      assert.equal(board.length, 8);
      for (const row of board) assert.equal(row.length, 8);
      assertTileValues(board, 6);
      assert.deepEqual(findMatches(board), [], `seed ${seed}: no matches after shuffle`);
      assert.equal(hasValidMove(board), true, `seed ${seed}: legal move after shuffle`);
      assert.equal(isStableBoard(board), true);
      // Since no fallback is needed on a balanced 8x8, the multiset is preserved.
      assert.deepEqual(countValues(board), before);
    }
  });

  test('is deterministic for the same input board and seed', () => {
    for (const seed of [1, 7, 42, 2024]) {
      const a = createBoard(rngFor(seed));
      const b = createBoard(rngFor(seed));
      shuffleBoard(a, rngFor(seed + 1000));
      shuffleBoard(b, rngFor(seed + 1000));
      assert.deepEqual(a, b, `seed ${seed} shuffles identically`);
    }
  });

  test('different shuffle seeds usually give different arrangements', () => {
    const arrangements = new Set();
    for (let seed = 1; seed <= 8; seed++) {
      const board = createBoard(rngFor(5));
      shuffleBoard(board, rngFor(seed * 13));
      arrangements.add(boardToRows(board).join('/'));
    }
    assert.ok(arrangements.size >= 7, `expected varied shuffles, got ${arrangements.size}/8`);
  });

  test('repairs a board that already contains a match', () => {
    const board = boardFrom([
      '000123',
      '120120',
      '012012',
      '201201',
      '120120',
      '012012',
    ]);
    assert.ok(findMatches(board).length > 0, 'fixture starts with a match');
    shuffleBoard(board, rngFor(11));
    assert.equal(board.length, 6);
    for (const row of board) assert.equal(row.length, 6);
    assertTileValues(board, 6);
    assert.deepEqual(findMatches(board), []);
    assert.equal(hasValidMove(board), true);
  });

  test('guarantees a stable board even from an all-zero board (fallback path)', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const board = Array.from({ length: 8 }, () => Array(8).fill(0));
      shuffleBoard(board, rngFor(seed));
      assert.equal(board.length, 8);
      for (const row of board) assert.equal(row.length, 8);
      assertTileValues(board, 6);
      assert.deepEqual(findMatches(board), [], `seed ${seed}: no matches`);
      assert.equal(hasValidMove(board), true, `seed ${seed}: has a legal move`);
    }
  });

  test('keeps non-square dimensions', () => {
    const board = boardFrom([
      '000123',
      '112233',
      '223311',
      '331122',
      '012012',
      '120120',
    ]);
    shuffleBoard(board, rngFor(3));
    assert.equal(board.length, 6);
    for (const row of board) assert.equal(row.length, 6);
    assertTileValues(board, 6);
    assert.deepEqual(findMatches(board), []);
    assert.equal(hasValidMove(board), true);
  });
});

// ============================================================================
// scoreRuns
// ============================================================================

describe('scoreRuns', () => {
  const h3 = (row, col) =>
    run('h', [cell(row, col), cell(row, col + 1), cell(row, col + 2)]);
  const v3 = (row, col) =>
    run('v', [cell(row, col), cell(row + 1, col), cell(row + 2, col)]);
  const h4 = (row, col) =>
    run('h', [cell(row, col), cell(row, col + 1), cell(row, col + 2), cell(row, col + 3)]);
  const v4 = (row, col) =>
    run('v', [cell(row, col), cell(row + 1, col), cell(row + 2, col), cell(row + 3, col)]);
  const h5 = (row, col) =>
    run('h', [
      cell(row, col),
      cell(row, col + 1),
      cell(row, col + 2),
      cell(row, col + 3),
      cell(row, col + 4),
    ]);
  const h6 = (row, col) =>
    run('h', [
      cell(row, col),
      cell(row, col + 1),
      cell(row, col + 2),
      cell(row, col + 3),
      cell(row, col + 4),
      cell(row, col + 5),
    ]);
  const h7 = (row, col) =>
    run('h', [
      cell(row, col),
      cell(row, col + 1),
      cell(row, col + 2),
      cell(row, col + 3),
      cell(row, col + 4),
      cell(row, col + 5),
      cell(row, col + 6),
    ]);

  test('a 3-match scores 90 at cascade 1 (default and explicit)', () => {
    assert.equal(scoreRuns([h3(0, 0)]), 90);
    assert.equal(scoreRuns([h3(0, 0)], 1), 90);
    assert.equal(scoreRuns([v3(4, 4)]), 90);
  });

  test('a 4-match scores 90 + 30 + 20 = 140; a 5-match scores 150 + 40 = 190', () => {
    assert.equal(scoreRuns([h4(0, 0)]), 140);
    assert.equal(scoreRuns([v4(0, 0)]), 140);
    assert.equal(scoreRuns([h5(0, 0)]), 190);
  });

  test('longer runs scale robustly: each tile beyond 3 adds 30 base + 20 run bonus', () => {
    // 6-run: 6*30 = 180 base + (6-3)*20 = 60 bonus -> 240
    assert.equal(scoreRuns([h6(0, 0)]), 240);
    // 7-run: 7*30 = 210 base + (7-3)*20 = 80 bonus -> 290
    assert.equal(scoreRuns([h7(0, 0)]), 290);
  });

  test('cascade multiplies the whole score', () => {
    assert.equal(scoreRuns([h3(0, 0)], 2), 180);
    assert.equal(scoreRuns([h3(0, 0)], 3), 270);
    assert.equal(scoreRuns([h4(0, 0)], 2), 280);
    assert.equal(scoreRuns([h5(0, 0)], 3), 570);
    assert.equal(scoreRuns([h6(0, 0)], 2), 480);
  });

  test('cascade values below 1 are treated as cascade 1', () => {
    assert.equal(scoreRuns([h3(0, 0)], 0), 90);
    assert.equal(scoreRuns([h3(0, 0)], -3), 90);
  });

  test('disjoint runs add up', () => {
    assert.equal(scoreRuns([h3(0, 0), v3(0, 5)]), 180);
    assert.equal(scoreRuns([h3(0, 0), h4(2, 2), h5(5, 0)], 2), (90 + 140 + 190) * 2);
  });

  test('L intersection: base cells de-duplicate, no run bonuses (5 cells -> 150)', () => {
    // Horizontal (2,2)-(2,3)-(2,4) and vertical (2,2)-(3,2)-(4,2) share (2,2).
    assert.equal(scoreRuns([h3(2, 2), v3(2, 2)]), 150);
  });

  test('T intersection: base cells de-duplicate, no run bonuses (5 cells -> 150)', () => {
    // Horizontal (1,1)-(1,2)-(1,3) and vertical (1,2)-(2,2)-(3,2) share (1,2).
    assert.equal(scoreRuns([h3(1, 1), v3(1, 2)]), 150);
  });

  test('intersecting 3-run and 4-run: de-duped base cells plus both run bonuses', () => {
    // h3 at row 0 cols 0..2 and v4 at col 2 rows 0..3 share (0,2):
    // unique cells = 3 + 4 - 1 = 6 -> 180 base; bonuses 0 + 20 -> 200.
    assert.equal(scoreRuns([h3(0, 0), v4(0, 2)]), 200);
    assert.equal(scoreRuns([h3(0, 0), v4(0, 2)], 2), 400);
  });

  test('intersecting 5-run and 4-run: base de-duped, both bonuses preserved', () => {
    // h5 at row 2 cols 0..4 and v4 at col 2 rows 2..5 share (2,2):
    // unique cells = 5 + 4 - 1 = 8 -> 240 base; bonuses 40 + 20 = 60 -> 300.
    assert.equal(scoreRuns([h5(2, 0), v4(2, 2)]), 300);
  });

  test('no runs scores 0', () => {
    assert.equal(scoreRuns([]), 0);
    assert.equal(scoreRuns([], 3), 0);
  });

  test('integrates with findMatches on real boards', () => {
    const three = boardFrom([
      '01201',
      '11120',
      '20102',
      '02010',
    ]);
    assert.equal(scoreRuns(findMatches(three)), 90);

    const four = boardFrom([
      '01320',
      '12301',
      '01320',
      '20312',
      '12010',
    ]);
    assert.equal(scoreRuns(findMatches(four)), 140);

    const five = boardFrom([
      '01031',
      '22222',
      '10130',
      '03013',
    ]);
    assert.equal(scoreRuns(findMatches(five)), 190);

    const six = boardFrom([
      '010210',
      '333333',
      '102101',
      '031032',
    ]);
    assert.equal(scoreRuns(findMatches(six)), 240);

    const lShape = boardFrom([
      '01234',
      '12340',
      '34555',
      '40512',
      '01523',
    ]);
    assert.equal(findMatches(lShape).length, 2);
    assert.equal(scoreRuns(findMatches(lShape)), 150);

    const multi = boardFrom([
      '000123',
      '120401',
      '012412',
      '201420',
      '123031',
      '312555',
    ]);
    // three disjoint 3-runs -> 3 * 90 = 270
    assert.equal(findMatches(multi).length, 3);
    assert.equal(scoreRuns(findMatches(multi)), 270);
    assert.equal(scoreRuns(findMatches(multi), 2), 540);
  });
});

// ============================================================================
// rng helpers (js/rng.js)
// ============================================================================

describe('rng helpers', () => {
  const take = (rng, n) => Array.from({ length: n }, () => rng());

  test('mulberry32 is deterministic, stays in [0, 1), and differs across seeds', () => {
    const seqA = take(mulberry32(123), 50);
    const seqB = take(mulberry32(123), 50);
    const seqC = take(mulberry32(124), 50);
    assert.deepEqual(seqA, seqB);
    assert.notDeepEqual(seqA, seqC);
    for (const x of seqA) assert.ok(Number.isFinite(x) && x >= 0 && x < 1, `bad value ${x}`);
  });

  test('mulberry32 accepts query-style numeric strings and normalizes to uint32', () => {
    assert.deepEqual(take(mulberry32('42'), 10), take(mulberry32(42), 10));
    assert.deepEqual(take(mulberry32(0), 10), take(mulberry32(0), 10));
    assert.deepEqual(take(mulberry32(0), 10), take(mulberry32(2 ** 32), 10));
    assert.deepEqual(take(mulberry32(3), 10), take(mulberry32(3 + 2 ** 32), 10));
    assert.deepEqual(take(mulberry32(-1), 10), take(mulberry32(4294967295), 10));
    for (const x of take(mulberry32('seed-string'), 20)) assert.ok(x >= 0 && x < 1);
  });

  test('randomInt returns integers in [0, maxExclusive)', () => {
    const rng = mulberry32(9);
    for (let i = 0; i < 200; i++) {
      const n = randomInt(rng, 6);
      assert.ok(Number.isInteger(n) && n >= 0 && n < 6);
    }
    assert.throws(() => randomInt(rng, 0), RangeError);
    assert.throws(() => randomInt(rng, -2), RangeError);
  });

  test('randomChoice picks existing elements and rejects empty lists', () => {
    const rng = mulberry32(17);
    const items = ['a', 'b', 'c'];
    for (let i = 0; i < 50; i++) assert.ok(items.includes(randomChoice(rng, items)));
    assert.throws(() => randomChoice(rng, []), RangeError);
  });

  test('shuffleArray is a deterministic permutation and does not mutate the input', () => {
    const input = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const out1 = shuffleArray(mulberry32(5), input);
    const out2 = shuffleArray(mulberry32(5), input);
    assert.deepEqual(out1, out2);
    assert.deepEqual(input, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.notEqual(out1, input);
    assert.deepEqual(out1.slice().sort((a, b) => a - b), input);
  });

  test('resolveRng accepts a function, {rng}, and falls back to Math.random', () => {
    const fn = () => 0.5;
    assert.equal(resolveRng(fn), fn);
    assert.equal(resolveRng({ rng: fn }), fn);
    assert.equal(typeof resolveRng(undefined), 'function');
    assert.equal(typeof resolveRng(null), 'function');
    assert.equal(typeof resolveRng({}), 'function');
    assert.throws(() => resolveRng({ rng: 5 }), TypeError);
  });
});

// ============================================================================
// Fixture sanity (guards the hand-verified boards used above)
// ============================================================================

describe('fixtures', () => {
  test('TWO_MOVE_BOARD_ROWS has no matches', () => {
    assert.deepEqual(findMatches(boardFrom(TWO_MOVE_BOARD_ROWS)), []);
  });

  test('dead fixture board has no matches and no moves', () => {
    assert.deepEqual(findMatches(boardFrom(DEAD_BOARD_ROWS)), []);
    assert.equal(hasValidMove(boardFrom(DEAD_BOARD_ROWS)), false);
  });

  test('gravity fixture has values only in 0..5 and no matches required', () => {
    const board = boardFrom(GRAVITY_ROWS);
    assert.equal(board.length, 5);
    for (const row of board) assert.equal(row.length, 4);
    assert.equal(board.flat().filter((v) => v === null).length, 9);
  });

  test('rowMajor helper sorts by row then col without mutating input', () => {
    const input = [cell(2, 0), cell(1, 5), cell(1, 2)];
    assert.deepEqual(rowMajor(input), [cell(1, 2), cell(1, 5), cell(2, 0)]);
    assert.deepEqual(input, [cell(2, 0), cell(1, 5), cell(1, 2)]);
  });
});
