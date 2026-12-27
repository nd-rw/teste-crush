// Unit tests for special candies (section #1) — js/specials.js, color-aware
// engine rules, session creation/activation/chains/gift cadence and scoring.
// Run with: node --test tests/specials.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  SPECIAL_KINDS,
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COLOR_BOMB,
  COCONUT_WHEEL,
  COLORING,
  MYSTERY,
  LUCKY,
  ACTION_KINDS,
  MYSTERY_REVEAL_POOL,
  LUCKY_REVEAL_POOL,
  encodeSpecial,
  isSpecial,
  specialKind,
  tileColor,
  specialName,
  specialEffectLabel,
  isActionSpecial,
  isRevealSpecial,
  isColorBomb,
} from '../js/specials.js';

import {
  createBoard,
  findMatches,
  findSquares,
  matchedCells,
  canSwap,
  validMoves,
  hasValidMove,
  clearCells,
  applyGravity,
  shuffleBoard,
} from '../js/engine.js';

import {
  createSession,
  trySwap,
  tryActivate,
  ensurePlayable,
} from '../js/session.js';

import { mulberry32, randomInt } from '../js/rng.js';
import {
  rngFor,
  cloneBoard,
  boardFrom,
  countValues,
  deadBoard,
} from './helpers.mjs';

const cell = (row, col) => ({ row, col });
const S = (kind, color = 0) => encodeSpecial(kind, color);

// 6x6 playable-ish Latin board (no 3-runs, no 2x2 squares) used as the clean
// canvas for hand-crafted special fixtures.
const BASE6_ROWS = [
  [0, 1, 2, 3, 4, 5],
  [1, 2, 3, 4, 5, 0],
  [2, 3, 4, 5, 0, 1],
  [3, 4, 5, 0, 1, 2],
  [4, 5, 0, 1, 2, 3],
  [5, 0, 1, 2, 3, 4],
];
function base6() {
  return BASE6_ROWS.map((row) => row.slice());
}

function keysOf(cells) {
  return cells.map((c) => `${c.row},${c.col}`).sort();
}

function matchEvents(result) {
  return result.events.filter((ev) => ev.type === 'match');
}

function firstMatch(result) {
  return result.events.find((ev) => ev.type === 'match');
}

function rectKeys(row0, col0, row1, col1) {
  const out = [];
  for (let r = row0; r <= row1; r++) {
    for (let c = col0; c <= col1; c++) out.push(`${r},${c}`);
  }
  return out.sort();
}

function sessionForRows(rows, seed = 5) {
  return createSession({ seed, board: rows.map((row) => row.slice()) });
}

// ============================================================================
// Encoding helpers (js/specials.js)
// ============================================================================

describe('special tile encoding helpers', () => {
  test('encodeSpecial follows 8 + kindIndex*6 + color and round-trips every kind/color', () => {
    assert.equal(SPECIAL_KINDS.length, 9);
    SPECIAL_KINDS.forEach((kind, kindIndex) => {
      if (kind === COLOR_BOMB) {
        const value = encodeSpecial(COLOR_BOMB);
        assert.equal(value, 8 + kindIndex * 6);
        assert.equal(value, 32);
        assert.equal(isSpecial(value), true);
        assert.equal(specialKind(value), COLOR_BOMB);
        assert.equal(tileColor(value), -1);
        // Color Bomb ignores any color argument and stays canonical.
        assert.equal(encodeSpecial(COLOR_BOMB, 4), 32);
        return;
      }
      for (let color = 0; color < 6; color++) {
        const value = encodeSpecial(kind, color);
        assert.equal(value, 8 + kindIndex * 6 + color, `${kind}/${color} formula`);
        assert.equal(isSpecial(value), true);
        assert.equal(specialKind(value), kind);
        assert.equal(tileColor(value), color);
        assert.equal(encodeSpecial(kind, color), value, 'stable encoding');
      }
    });
  });

  test('isSpecial/specialKind/tileColor treat plain tiles, holes and invalid codes correctly', () => {
    for (let plain = 0; plain <= 5; plain++) {
      assert.equal(isSpecial(plain), false);
      assert.equal(specialKind(plain), null);
      assert.equal(tileColor(plain), plain);
    }
    for (const bad of [null, undefined, -1, 6, 7, 33, 34, 37, 62, 99, 1.5, '8', NaN]) {
      assert.equal(isSpecial(bad), false, `isSpecial(${String(bad)})`);
      assert.equal(specialKind(bad), null);
      assert.equal(tileColor(bad), null);
    }
    assert.equal(isSpecial(S(STRIPED_ROW, 0)), true);
    assert.equal(isSpecial(S(LUCKY, 5)), true);
    assert.equal(S(LUCKY, 5), 61);
    assert.equal(isColorBomb(S(COLOR_BOMB)), true);
    assert.equal(isColorBomb(S(WRAPPED, 0)), false);
  });

  test('encodeSpecial rejects unknown kinds and bad colors', () => {
    assert.throws(() => encodeSpecial('nope'), RangeError);
    assert.throws(() => encodeSpecial(STRIPED_ROW, -1), RangeError);
    assert.throws(() => encodeSpecial(STRIPED_ROW, 6), RangeError);
    assert.throws(() => encodeSpecial(WRAPPED, 1.5), RangeError);
    assert.throws(() => encodeSpecial(WRAPPED, '2'), RangeError);
  });

  test('specialName / effect labels are friendly strings and action classification is exact', () => {
    const names = new Set();
    for (const kind of SPECIAL_KINDS) {
      const name = specialName(kind);
      assert.equal(typeof name, 'string');
      assert.ok(name.length > 0);
      names.add(name);
      assert.equal(typeof specialEffectLabel(kind), 'string');
      const action = ACTION_KINDS.includes(kind);
      assert.equal(isActionSpecial(S(kind, 1)), action, `${kind} encoded action flag`);
      assert.equal(isActionSpecial(kind), action, `${kind} string action flag`);
      assert.equal(isRevealSpecial(S(kind, 1)), kind === MYSTERY || kind === LUCKY);
    }
    assert.equal(names.size, SPECIAL_KINDS.length);
    assert.equal(specialName('nope'), null);
    assert.equal(specialEffectLabel('nope'), null);
    assert.equal(isActionSpecial(0), false);
    assert.equal(isActionSpecial(null), false);
    assert.equal(ACTION_KINDS.length, 7);
    assert.deepEqual(MYSTERY_REVEAL_POOL, [
      STRIPED_ROW,
      STRIPED_COL,
      WRAPPED,
      FISH,
      COCONUT_WHEEL,
      COLORING,
      COLOR_BOMB,
    ]);
    assert.deepEqual(LUCKY_REVEAL_POOL, [COLOR_BOMB, COCONUT_WHEEL, COLORING]);
  });
});

// ============================================================================
// Color-aware engine rules
// ============================================================================

describe('color-aware engine matching and squares', () => {
  test('plain tiles and colored specials match together by tileColor', () => {
    const board = [
      [0, S(STRIPED_ROW, 0), S(WRAPPED, 0)],
      [1, 3, 4],
      [2, 4, 5],
    ];
    const runs = findMatches(board);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].orientation, 'h');
    assert.equal(runs[0].length, 3);
    assert.deepEqual(runs[0].cells, [cell(0, 0), cell(0, 1), cell(0, 2)]);
    assert.deepEqual(
      matchedCells(board),
      [cell(0, 0), cell(0, 1), cell(0, 2)],
    );
  });

  test('Color Bomb never matches and acts as a color gap', () => {
    const split = [
      [0, S(COLOR_BOMB), 0, 0, 1],
      [1, 2, 3, 4, 5],
      [2, 3, 4, 5, 0],
    ];
    assert.deepEqual(findMatches(split), []);
    const bombs = [
      [S(COLOR_BOMB), S(COLOR_BOMB), S(COLOR_BOMB)],
      [1, 2, 3],
      [4, 5, 0],
    ];
    assert.deepEqual(findMatches(bombs), []);
    // A run of 3 colored tiles adjacent to a bomb still matches without the bomb.
    const nextToBomb = [
      [S(COLOR_BOMB), 2, 2, 2, 4],
      [1, 3, 4, 5, 0],
      [2, 4, 5, 0, 1],
    ];
    const runs = findMatches(nextToBomb);
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0].cells, [cell(0, 1), cell(0, 2), cell(0, 3)]);
  });

  test('findSquares returns deterministic row-major 2x2 same-color blocks', () => {
    const board = [
      [0, 0, 1, 2],
      [0, 0, 1, 3],
      [2, 3, 4, 5],
    ];
    assert.deepEqual(findSquares(board), [
      {
        orientation: 'square',
        length: 4,
        color: 0,
        cells: [cell(0, 0), cell(0, 1), cell(1, 0), cell(1, 1)],
      },
    ]);
    // Two overlapping squares in a 2x3 block of the same color.
    const block = [
      [0, 0, 0],
      [0, 0, 0],
      [1, 2, 3],
    ];
    const squares = findSquares(block);
    assert.equal(squares.length, 2);
    assert.deepEqual(squares.map((sq) => sq.cells[0]), [cell(0, 0), cell(0, 1)]);
    // Specials match by color in squares; Color Bomb breaks a square.
    assert.equal(findSquares([[S(WRAPPED, 2), S(FISH, 2)], [2, S(STRIPED_ROW, 2)]])[0].color, 2);
    assert.deepEqual(findSquares([[S(COLOR_BOMB), 2], [2, 2]]), []);
    assert.deepEqual(findSquares([[S(COLOR_BOMB), S(COLOR_BOMB)], [S(COLOR_BOMB), S(COLOR_BOMB)]]), []);
  });

  test('canSwap allows Color Bomb swaps and color-aware special matches only', () => {
    const board = [
      [0, S(WRAPPED, 0), 4, 5],
      [1, 2, 0, 4],
      [2, 3, 4, 5],
    ];
    // Plain 0 + wrapped(color 0) + swapped-in plain 0 forms a color run of 3.
    assert.equal(canSwap(board, cell(0, 2), cell(1, 2)), true);

    // Color Bomb can swap with any adjacent non-null tile, including another bomb.
    const bombBoard = [
      [S(COLOR_BOMB), 1, 2],
      [3, S(COLOR_BOMB), 4],
      [5, 0, 1],
    ];
    assert.equal(canSwap(bombBoard, cell(0, 0), cell(0, 1)), true);
    assert.equal(canSwap(bombBoard, cell(0, 0), cell(1, 0)), true);
    assert.equal(canSwap(bombBoard, cell(0, 0), cell(1, 1)), false, 'diagonal');
    assert.equal(canSwap(bombBoard, cell(0, 0), cell(0, 2)), false, 'not adjacent');

    // Two identical Color Bombs are allowed despite equal encoded values.
    const twoBombs = [
      [S(COLOR_BOMB), S(COLOR_BOMB), 2],
      [3, 4, 5],
      [0, 1, 2],
    ];
    assert.equal(canSwap(twoBombs, cell(0, 0), cell(0, 1)), true);

    // Equal plain/non-bomb specials are rejected; Mystery/Lucky do not swap freely.
    const base = base6();
    assert.equal(canSwap(base, cell(0, 0), cell(1, 0)), false, 'no match after swap');
    const wrapped = base6();
    wrapped[0][0] = S(WRAPPED, 0);
    assert.equal(canSwap(wrapped, cell(0, 0), cell(1, 0)), false);
    const mystery = base6();
    mystery[0][0] = S(MYSTERY, 0);
    assert.equal(canSwap(mystery, cell(0, 0), cell(1, 0)), false, 'mystery swaps only via match/bomb');
    const lucky = base6();
    lucky[0][0] = S(LUCKY, 0);
    assert.equal(canSwap(lucky, cell(0, 0), cell(1, 0)), false);

    // Adjacent Mystery can still swap when the swap creates a color run.
    const mysteryMatch = [
      [S(MYSTERY, 1), 4, 1, 1],
      [4, 2, 3, 5],
      [2, 3, 4, 0],
    ];
    assert.equal(canSwap(mysteryMatch, cell(0, 0), cell(0, 1)), true);
  });

  test('hasValidMove/validMoves include Color Bomb swaps even on a dead board', () => {
    const dead = deadBoard();
    assert.equal(hasValidMove(dead), false);
    dead[0][0] = S(COLOR_BOMB);
    assert.equal(hasValidMove(dead), true);
    const moves = validMoves(dead);
    const has = (a, b) => moves.some((m) => m.a.row === a.row && m.a.col === a.col && m.b.row === b.row && m.b.col === b.col);
    assert.equal(has(cell(0, 0), cell(0, 1)), true);
    assert.equal(has(cell(0, 0), cell(1, 0)), true);
    // Board was not mutated by probing.
    assert.equal(dead[0][0], S(COLOR_BOMB));
  });

  test('createBoard still produces only plain 0..5 tiles', () => {
    const board = createBoard(rngFor(2025));
    for (const row of board) {
      for (const v of row) {
        assert.ok(Number.isInteger(v) && v >= 0 && v <= 5);
        assert.equal(isSpecial(v), false);
      }
    }
  });

  test('clearCells, applyGravity and shuffleBoard handle special codes transparently', () => {
    // clearCells accepts special codes.
    const cleared = [[S(WRAPPED, 1), 2]];
    clearCells(cleared, [cell(0, 0)]);
    assert.equal(cleared[0][0], null);

    // applyGravity preserves special values and consumes RNG only for plain spawns
    // in the exact same column/row order.
    const board = [
      [null, 0],
      [S(WRAPPED, 1), null],
      [null, 2],
    ];
    const { movements, spawns } = applyGravity(board, rngFor(3));
    assert.equal(board[2][0], S(WRAPPED, 1), 'special survived and fell');
    assert.ok(
      movements.some(
        (m) => m.col === 0 && m.fromRow === 1 && m.toRow === 2 && m.value === S(WRAPPED, 1),
      ),
    );
    assert.deepEqual(
      spawns.map((sp) => [sp.col, sp.row]),
      [
        [0, 0],
        [0, 1],
        [1, 0],
      ],
    );
    for (const sp of spawns) {
      assert.ok(Number.isInteger(sp.value) && sp.value >= 0 && sp.value <= 5);
    }
    const expectedRng = rngFor(3);
    assert.deepEqual(
      spawns.map((sp) => sp.value),
      [randomInt(expectedRng, 6), randomInt(expectedRng, 6), randomInt(expectedRng, 6)],
      'refill values follow the same RNG order as plain boards',
    );

    // shuffleBoard keeps special tiles in the multiset when a permutation works.
    const full = createBoard(rngFor(7));
    full[0][0] = S(COCONUT_WHEEL, 3);
    full[7][7] = S(COLOR_BOMB);
    const beforeCounts = countValues(full);
    shuffleBoard(full, rngFor(99));
    assert.deepEqual(countValues(full), beforeCounts, 'specials preserved by shuffle permutation');
    assert.deepEqual(findMatches(full), []);
    assert.deepEqual(findSquares(full), []);
    assert.equal(hasValidMove(full), true);
  });
});

// ============================================================================
// Special creation from match shapes
// ============================================================================

describe('special creation from match shapes', () => {
  test('horizontal 4-run creates a stripedCol at the swapped pivot cell', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = 0;
    rows[1][2] = 4;
    rows[1][3] = 0;
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const result = trySwap(session, cell(1, 2), cell(2, 2));
    const m = firstMatch(result);
    assert.deepEqual(m.created, [
      { row: 1, col: 2, value: S(STRIPED_COL, 0), kind: STRIPED_COL },
    ]);
    assert.equal(m.created[0].row, 1);
    assert.equal(m.created[0].col, 2, 'swapped cell pivot beats the middle cell');
    assert.equal(m.board[1][2], S(STRIPED_COL, 0));
    assert.equal(m.board[1][0], null);
    assert.equal(m.cleared.length, 4);
    assert.equal(m.gained, 140);
  });

  test('vertical 4-run creates a stripedRow at the swapped pivot cell', () => {
    const rows = base6();
    rows[0][1] = 0;
    rows[1][1] = 0;
    rows[2][1] = 3;
    rows[3][1] = 0;
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(2, 1), cell(2, 2)));
    assert.deepEqual(m.created, [
      { row: 2, col: 1, value: S(STRIPED_ROW, 0), kind: STRIPED_ROW },
    ]);
    assert.equal(m.board[2][1], S(STRIPED_ROW, 0));
    assert.equal(m.gained, 140);
  });

  test('L/T intersection of 5 unique cells creates a Wrapped at the intersection', () => {
    const rows = base6();
    rows[1][1] = 0;
    rows[2][2] = 0;
    rows[2][3] = 0;
    rows[2][4] = 5;
    rows[3][1] = 0;
    rows[4][1] = 0;
    rows[5][1] = 2;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(2, 1), cell(1, 1)));
    assert.equal(m.runs.length, 2);
    assert.equal(m.cleared.length, 5);
    assert.deepEqual(m.created, [
      { row: 2, col: 1, value: S(WRAPPED, 0), kind: WRAPPED },
    ]);
    assert.equal(m.board[2][1], S(WRAPPED, 0));
    assert.equal(m.gained, 150);
  });

  test('straight 5-run creates a colorless Color Bomb', () => {
    const rows = base6();
    rows[1] = [0, 0, 4, 0, 0, 3];
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(1, 2), cell(2, 2)));
    assert.equal(m.runs[0].length, 5);
    assert.deepEqual(m.created, [
      { row: 1, col: 2, value: S(COLOR_BOMB), kind: COLOR_BOMB },
    ]);
    assert.equal(m.created[0].value, 32);
    assert.equal(m.board[1][2], 32);
    assert.equal(m.gained, 190);
  });

  test('straight 6-run creates a Coloring Candy at the middle cell (and reveals a tapped Mystery)', () => {
    const rows = base6();
    for (let c = 0; c < 6; c++) rows[0][c] = 0;
    rows[3][3] = S(MYSTERY, 1);
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(3, 3));
    const m = firstMatch(result);
    assert.equal(m.runs.length, 1);
    assert.equal(m.runs[0].length, 6);
    assert.deepEqual(m.created, [
      { row: 0, col: 2, value: S(COLORING, 0), kind: COLORING },
    ]);
    assert.equal(m.board[0][2], S(COLORING, 0));
    assert.equal(m.revealed.length, 1);
    assert.equal(m.revealed[0].row, 3);
    assert.equal(m.revealed[0].col, 3);
    assert.equal(m.board[3][3], m.revealed[0].value);
    // 6 run cells + 1 revealed source = 7 consumed; 6*30 + (6-3)*20 = 240 -> x? cascade 1
    assert.equal(m.cleared.length, 7);
    assert.equal(m.gained, 7 * 30 + 60);
  });

  test('2x2 square creates a Fish at the square top-left', () => {
    const rows = base6();
    rows[1][1] = 0;
    rows[1][2] = 0;
    rows[2][1] = 0;
    rows[2][2] = 0;
    rows[0][0] = S(MYSTERY, 3);
    assert.deepEqual(findMatches(rows), []);
    assert.equal(findSquares(rows).length, 1);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(0, 0)));
    assert.deepEqual(m.runs, []);
    assert.equal(m.squares.length, 1);
    assert.equal(m.activated.length, 0);
    assert.deepEqual(m.created, [
      { row: 1, col: 1, value: S(FISH, 0), kind: FISH },
    ]);
    assert.equal(m.board[1][1], S(FISH, 0));
    assert.equal(m.cleared.length, 5, '4 square cells + revealed source');
    assert.equal(m.gained, 150);
  });

  test('non-swapped 4-run uses the middle cell as pivot', () => {
    const rows = base6();
    rows[0] = [0, 5, 5, 5, 5, 2];
    rows[4][1] = S(MYSTERY, 2);
    assert.deepEqual(findMatches(rows).length, 1);
    assert.deepEqual(findSquares(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(4, 1)));
    assert.equal(m.runs[0].length, 4);
    // cells are cols 1..4 -> floor((4-1)/2) = index 1 -> col 2
    assert.deepEqual(m.created, [
      { row: 0, col: 2, value: S(STRIPED_COL, 5), kind: STRIPED_COL },
    ]);
  });

  test('plain 3-match creates no special', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = 0;
    rows[1][2] = 4;
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(1, 2), cell(2, 2)));
    assert.equal(m.runs.length, 1);
    assert.equal(m.runs[0].length, 3);
    assert.deepEqual(m.created, []);
    assert.equal(m.board[1][0], null);
    assert.equal(m.board[1][1], null);
    assert.equal(m.board[1][2], null);
    assert.equal(m.cleared.length, 3);
    assert.equal(m.gained, 90);
  });

  test('creation also happens on cascaded matches (seed 11 L-shape -> Wrapped on cascade 2)', () => {
    const session = createSession({
      seed: 11,
      board: boardFrom(['4531', '4532', '0014', '1205']),
    });
    const result = trySwap(session, cell(2, 2), cell(3, 2));
    const matches = matchEvents(result);
    assert.equal(matches.length, 4);
    assert.deepEqual(matches[1].created, [
      { row: 0, col: 2, value: S(WRAPPED, 3), kind: WRAPPED },
    ]);
    assert.equal(matches[1].board[0][2], S(WRAPPED, 3));
    assert.equal(matches[2].created.length, 0);
  });
});

// ============================================================================
// Striped candies
// ============================================================================

describe('striped candies', () => {
  test('tapping stripedRow clears the whole row; tapping stripedCol clears the whole column', () => {
    const rowsRow = base6();
    rowsRow[2][1] = S(STRIPED_ROW, 0);
    const rowSession = sessionForRows(rowsRow, 5);
    const rowResult = tryActivate(rowSession, cell(2, 1));
    const rowMatch = firstMatch(rowResult);
    assert.equal(rowResult.events[0].type, 'activate');
    assert.deepEqual(rowResult.events[0].coord, cell(2, 1));
    assert.equal(rowResult.events[0].kind, STRIPED_ROW);
    assert.deepEqual(keysOf(rowMatch.cleared), rectKeys(2, 0, 2, 5));
    assert.deepEqual(rowMatch.activated, [
      { row: 2, col: 1, value: S(STRIPED_ROW, 0), kind: STRIPED_ROW },
    ]);
    assert.equal(rowMatch.gained, 6 * 30);
    for (let c = 0; c < 6; c++) assert.equal(rowMatch.board[2][c], null);
    assert.equal(rowSession.stats.moves, 1);
    assert.equal(rowSession.stats.score, 180);

    const rowsCol = base6();
    rowsCol[2][1] = S(STRIPED_COL, 0);
    const colSession = sessionForRows(rowsCol, 5);
    const colMatch = firstMatch(tryActivate(colSession, cell(2, 1)));
    assert.deepEqual(keysOf(colMatch.cleared), rectKeys(0, 1, 5, 1));
    assert.equal(colMatch.activated[0].kind, STRIPED_COL);
    assert.equal(colMatch.gained, 6 * 30);
    for (let r = 0; r < 6; r++) assert.equal(colMatch.board[r][1], null);
  });

  test('a striped candy matched in a 3-run activates and clears its line', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = S(STRIPED_ROW, 0);
    rows[1][2] = 4;
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(1, 2), cell(2, 2)));
    assert.deepEqual(m.activated, [
      { row: 1, col: 1, value: S(STRIPED_ROW, 0), kind: STRIPED_ROW },
    ]);
    assert.deepEqual(keysOf(m.cleared), rectKeys(1, 0, 1, 5));
    assert.equal(m.gained, 6 * 30);
    for (let c = 0; c < 6; c++) assert.equal(m.board[1][c], null);
  });

  test('chain reaction: a stripedRow hits a wrapped inside its row and activates it too', () => {
    const rows = base6();
    rows[2][1] = S(STRIPED_ROW, 0);
    rows[2][4] = S(WRAPPED, 5);
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(2, 1));
    const matches = matchEvents(result);
    const m = matches[0];
    assert.deepEqual(
      m.activated.map((a) => a.kind),
      [STRIPED_ROW, WRAPPED],
    );
    const expectedRow = rectKeys(2, 0, 2, 5);
    const expectedWrapped = rectKeys(1, 3, 3, 5);
    assert.deepEqual(
      keysOf(m.cleared),
      Array.from(new Set([...expectedRow, ...expectedWrapped])).sort(),
    );
    // The wrapped schedules its delayed second blast for the next cascade step.
    assert.equal(matches.length >= 2, true);
    assert.deepEqual(keysOf(matches[1].cleared), expectedWrapped);
    assert.equal(matches[1].activated.length, 0);
  });
});

// ============================================================================
// Wrapped candies
// ============================================================================

describe('wrapped candies', () => {
  test('wrapped clears 3x3 now and blasts the same 3x3 again after gravity/refill', () => {
    const rows = base6();
    rows[2][2] = S(WRAPPED, 0);
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(2, 2));
    const matches = matchEvents(result);
    assert.ok(matches.length >= 2, 'second blast is a new cascade step');
    const c1 = matches[0];
    const c2 = matches[1];
    const around = rectKeys(1, 1, 3, 3);
    assert.equal(c1.cascade, 1);
    assert.deepEqual(keysOf(c1.cleared), around);
    assert.deepEqual(c1.activated, [
      { row: 2, col: 2, value: S(WRAPPED, 0), kind: WRAPPED },
    ]);
    assert.equal(c1.gained, 9 * 30);
    assert.equal(c1.created.length, 0);
    assert.equal(c2.cascade, 2);
    assert.deepEqual(c2.runs, [], 'blast-only step has no runs');
    assert.deepEqual(keysOf(c2.cleared), around, 'second blast uses the same coordinates');
    assert.equal(c2.activated.length, 0);
    assert.equal(c2.gained, 9 * 30 * 2);
    // c2 fired on the post-gravity refilled board (different tile values).
    const c1Values = c1.cleared.map((c) => c.value).join(',');
    const c2Values = c2.cleared.map((c) => c.value).join(',');
    assert.notEqual(c1Values, c2Values);
    // The c1 fall/spawn board is full before c2 begins.
    const spawnBeforeC2 = result.events.find(
      (ev, i) => ev.type === 'spawn' && result.events[i + 1] && result.events[i + 1].type === 'match',
    );
    assert.ok(spawnBeforeC2);
    assert.equal(spawnBeforeC2.board.flat().filter((v) => v === null).length, 0);
  });

  test('multiple wrapped blasts union their pending cells in the next step', () => {
    const rows = base6();
    rows[2][2] = S(WRAPPED, 0);
    rows[2][3] = S(WRAPPED, 5);
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(2, 2));
    const matches = matchEvents(result);
    const c1 = matches[0];
    const c2 = matches[1];
    // First 3x3 hits the second wrapped, so both activate and both schedule blasts.
    assert.deepEqual(c1.activated.map((a) => a.kind), [WRAPPED, WRAPPED]);
    assert.deepEqual(keysOf(c1.cleared), rectKeys(1, 1, 3, 4));
    assert.equal(c1.gained, 12 * 30);
    assert.equal(c2.cascade, 2);
    assert.deepEqual(keysOf(c2.cleared), rectKeys(1, 1, 3, 4), 'union of both 3x3 blasts');
    assert.equal(c2.gained, 12 * 30 * 2);
  });
});

// ============================================================================
// Fish candies
// ============================================================================

describe('fish candies', () => {
  test('fish clears 3 random other tiles deterministically from the session RNG', () => {
    const rows = base6();
    rows[1][1] = S(FISH, 0);
    const build = () => sessionForRows(rows, 5);
    const resultA = tryActivate(build(), cell(1, 1));
    const resultB = tryActivate(build(), cell(1, 1));
    assert.deepEqual(resultA, resultB, 'same seed reproduces identical fish targets');
    const mA = firstMatch(resultA);
    assert.deepEqual(mA.activated, [
      { row: 1, col: 1, value: S(FISH, 0), kind: FISH },
    ]);
    assert.equal(mA.cleared.length, 4, 'fish itself + 3 targets');
    assert.equal(mA.cleared.filter((c) => c.row === 1 && c.col === 1).length, 1);

    const resultC = tryActivate(sessionForRows(rows, 6), cell(1, 1));
    const mC = firstMatch(resultC);
    assert.notDeepEqual(
      keysOf(mC.cleared),
      keysOf(mA.cleared),
      'different seed picks different targets',
    );
  });

  test('fish excludes cells already cleared by the current step', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = S(FISH, 0);
    rows[1][2] = 4;
    rows[2][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const result = trySwap(session, cell(1, 2), cell(2, 2));
    const m = firstMatch(result);
    assert.equal(m.runs[0].length, 3);
    assert.equal(m.cleared.length, 6, 'run of 3 + 3 fish targets');
    const runKeys = new Set(['1,0', '1,1', '1,2']);
    const clearedKeys = keysOf(m.cleared);
    for (const key of runKeys) assert.ok(clearedKeys.includes(key));
    const fishTargets = clearedKeys.filter((k) => !runKeys.has(k));
    assert.equal(fishTargets.length, 3);
    assert.equal(new Set(fishTargets).size, 3);
    assert.equal(m.activated[0].kind, FISH);
  });

  test('fish clears all remaining tiles when fewer than 3 are available', () => {
    const session = createSession({ seed: 5, board: base6() });
    // Leave only the fish and two other non-null tiles on the board.
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) session.board[r][c] = null;
    }
    session.board[0][0] = S(FISH, 0);
    session.board[2][2] = 1;
    session.board[4][4] = 2;
    const result = tryActivate(session, cell(0, 0));
    const m = firstMatch(result);
    assert.equal(m.cleared.length, 3);
    assert.deepEqual(keysOf(m.cleared), ['0,0', '2,2', '4,4']);
    assert.equal(m.gained, 90);
  });
});

// ============================================================================
// Color Bomb
// ============================================================================

describe('Color Bomb', () => {
  test('swapping a Color Bomb with a colored tile clears all tiles of that color plus the bomb', () => {
    const rows = base6();
    rows[2][2] = S(COLOR_BOMB);
    const session = sessionForRows(rows, 5);
    const before = cloneBoard(session.board);
    const result = trySwap(session, cell(2, 2), cell(2, 3)); // partner is color 5
    assert.equal(result.ok, true, 'Color Bomb swap is legal even without a normal match');
    assert.equal(result.events[0].type, 'swap');
    const swapped = cloneBoard(before);
    swapped[2][2] = 5;
    swapped[2][3] = S(COLOR_BOMB);
    assert.deepEqual(result.events[0].board, swapped);
    assert.deepEqual(findMatches(swapped), [], 'the swap itself forms no normal match');

    const m = firstMatch(result);
    assert.deepEqual(m.runs, []);
    // Every color-5 tile (including the moved partner at 2,2) + the bomb at 2,3.
    const expected = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (swapped[r][c] === 5) expected.push(`${r},${c}`);
      }
    }
    expected.push('2,3');
    assert.deepEqual(keysOf(m.cleared), Array.from(new Set(expected)).sort());
    assert.equal(m.cleared.length, 7);
    assert.deepEqual(m.activated, [
      { row: 2, col: 3, value: S(COLOR_BOMB), kind: COLOR_BOMB },
    ]);
    assert.equal(m.gained, 7 * 30);
    for (const c of m.cleared) assert.equal(m.board[c.row][c.col], null);
    assert.equal(session.stats.moves, 1);
    assert.ok(session.stats.score >= 210);
  });

  test('a special of the cleared color chain-activates', () => {
    const rows = base6();
    rows[2][2] = S(COLOR_BOMB);
    rows[2][3] = S(STRIPED_COL, 5);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(2, 2), cell(2, 3)));
    assert.deepEqual(
      m.activated.map((a) => a.kind),
      [COLOR_BOMB, STRIPED_COL],
    );
    // Board right after the swap: bomb at (2,3), striped color 5 at (2,2).
    const pre = base6();
    pre[2][2] = S(STRIPED_COL, 5);
    pre[2][3] = S(COLOR_BOMB);
    const expected = new Set(rectKeys(0, 2, 5, 2)); // stripedCol clears column 2
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (tileColor(pre[r][c]) === 5) expected.add(`${r},${c}`);
      }
    }
    expected.add('2,3'); // the Color Bomb itself
    assert.deepEqual(keysOf(m.cleared), Array.from(expected).sort());
    assert.equal(m.cleared.length, 11);
    assert.equal(m.gained, 11 * 30);
  });

  test('tapping a Color Bomb clears the most common color (tie-break lowest index)', () => {
    const rows = base6();
    rows[2][2] = S(COLOR_BOMB);
    // All six colors have 6 tiles before the swap; replacing (2,2) color 4 with
    // the bomb leaves colors 0,1,2,3,5 tied at 6 -> lowest index 0 wins.
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(2, 2));
    assert.equal(result.events[0].type, 'activate');
    assert.equal(result.events[0].kind, COLOR_BOMB);
    const m = firstMatch(result);
    const expected = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (rows[r][c] === 0) expected.push(`${r},${c}`);
      }
    }
    expected.push('2,2');
    assert.deepEqual(keysOf(m.cleared), expected.sort());
    assert.equal(m.cleared.length, 7);
    assert.equal(m.gained, 210);
  });

  test('swapping two Color Bombs clears the entire board', () => {
    const rows = base6();
    rows[2][2] = S(COLOR_BOMB);
    rows[2][3] = S(COLOR_BOMB);
    const session = sessionForRows(rows, 5);
    const result = trySwap(session, cell(2, 2), cell(2, 3));
    assert.equal(result.ok, true, 'identical Color Bombs may swap');
    const m = firstMatch(result);
    assert.equal(m.cleared.length, 36);
    assert.equal(m.board.flat().filter((v) => v !== null).length, 0);
    assert.deepEqual(m.activated.map((a) => a.kind), [COLOR_BOMB, COLOR_BOMB]);
    assert.equal(m.gained, 36 * 30);
  });

  test('a Color Bomb hit by another special blast uses the tap/blast rule', () => {
    const rows = base6();
    rows[2][1] = S(STRIPED_ROW, 0);
    rows[2][4] = S(COLOR_BOMB);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 1)));
    assert.deepEqual(
      m.activated.map((a) => a.kind),
      [STRIPED_ROW, COLOR_BOMB],
    );
    // Bomb picks most common color of the board (excluding the bomb): base6 with
    // two tiles replaced -> counts: color0..5 each 5/6; let's compute dynamically.
    const counts = new Array(6).fill(0);
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const v = rows[r][c];
        if (tileColor(v) >= 0) counts[tileColor(v)] += 1;
      }
    }
    let best = 0;
    for (let i = 1; i < 6; i++) if (counts[i] > counts[best]) best = i;
    const bombColorKeys = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (tileColor(rows[r][c]) === best) bombColorKeys.push(`${r},${c}`);
      }
    }
    for (const key of bombColorKeys) assert.ok(keysOf(m.cleared).includes(key));
  });
});

// ============================================================================
// Coconut Wheel
// ============================================================================

describe('coconut wheel', () => {
  test('tap default rolls horizontally right: converts 3 tiles to perpendicular stripes and detonates them', () => {
    const rows = base6();
    rows[2][1] = S(COCONUT_WHEEL, 0);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 1)));
    assert.equal(m.activated[0].kind, COCONUT_WHEEL);
    const stripes = m.activated.slice(1);
    assert.deepEqual(stripes.map((a) => [a.row, a.col, a.kind]), [
      [2, 2, STRIPED_COL],
      [2, 3, STRIPED_COL],
      [2, 4, STRIPED_COL],
    ]);
    // Horizontal roll -> stripedCols clearing columns 2,3,4; plus the wheel cell.
    const expected = new Set(rectKeys(0, 2, 5, 4));
    expected.add('2,1');
    assert.deepEqual(keysOf(m.cleared), Array.from(expected).sort());
    assert.equal(m.cleared.length, 19);
    assert.equal(m.gained, 19 * 30);
    // Converted stripes were detonated in the same step (no leftovers in board).
    assert.equal(m.board[0][2], null);
    assert.equal(m.board[5][4], null);
    assert.equal(m.board[2][1], null);
  });

  test('stop at the board edge when fewer than 3 tiles lie along the ray', () => {
    const rows = base6();
    rows[2][4] = S(COCONUT_WHEEL, 0);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 4)));
    const stripes = m.activated.slice(1);
    assert.equal(stripes.length, 1);
    assert.deepEqual([stripes[0].row, stripes[0].col, stripes[0].kind], [2, 5, STRIPED_COL]);
    const expected = new Set(rectKeys(0, 5, 5, 5));
    expected.add('2,4');
    assert.deepEqual(keysOf(m.cleared), Array.from(expected).sort());
    assert.equal(m.gained, 7 * 30);
  });

  test('swapped wheel rolls along the swap axis continuing away from where it came', () => {
    const rows = base6();
    rows[2][1] = S(COCONUT_WHEEL, 0);
    rows[2][2] = 3;
    rows[2][3] = 0;
    rows[2][4] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(2, 1), cell(2, 2)));
    // Wheel moved from (2,1) to (2,2), continues right into cols 3,4,5.
    assert.equal(m.activated[0].kind, COCONUT_WHEEL);
    assert.deepEqual(
      m.activated.slice(1).map((a) => [a.row, a.col, a.kind]),
      [
        [2, 3, STRIPED_COL],
        [2, 4, STRIPED_COL],
        [2, 5, STRIPED_COL],
      ],
    );
    const expected = new Set(rectKeys(0, 3, 5, 5));
    expected.add('2,2');
    assert.deepEqual(keysOf(m.cleared), Array.from(expected).sort());
    assert.equal(m.gained, 19 * 30);
    // Cells to the left were not touched.
    assert.notEqual(m.board[0][1], null);
  });

  test('matched wheel uses its run axis (vertical run -> rolls down into stripedRows)', () => {
    const rows = base6();
    rows[1][1] = 2;
    rows[2][1] = S(COCONUT_WHEEL, 0);
    rows[3][1] = 0;
    rows[1][2] = 0;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(1, 1), cell(1, 2)));
    assert.equal(m.runs[0].orientation, 'v');
    assert.deepEqual(
      m.activated.map((a) => [a.row, a.col, a.kind]),
      [
        [2, 1, COCONUT_WHEEL],
        [3, 1, STRIPED_ROW],
        [4, 1, STRIPED_ROW],
        [5, 1, STRIPED_ROW],
      ],
    );
    const expected = new Set(rectKeys(3, 0, 5, 5));
    expected.add('1,1');
    expected.add('2,1');
    assert.deepEqual(keysOf(m.cleared), Array.from(expected).sort());
    assert.equal(m.gained, 20 * 30);
  });
});

// ============================================================================
// Coloring Candy
// ============================================================================

describe('coloring candy', () => {
  test('tap converts the most common other color, does not clear converted tiles, and the new runs resolve next cascade', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = 1;
    rows[1][2] = 0;
    rows[3][3] = S(COLORING, 0);
    assert.deepEqual(findMatches(rows), []);
    assert.deepEqual(findSquares(rows), []);
    const session = sessionForRows(rows, 5);
    const result = tryActivate(session, cell(3, 3));
    const matches = matchEvents(result);
    const c1 = matches[0];
    assert.deepEqual(c1.activated, [
      { row: 3, col: 3, value: S(COLORING, 0), kind: COLORING },
    ]);
    assert.equal(c1.runs.length, 0);
    assert.equal(c1.cleared.length, 1);
    assert.equal(c1.cleared[0].row, 3);
    assert.equal(c1.cleared[0].col, 3);
    assert.equal(c1.gained, 30);
    assert.ok(c1.conversions.length > 0);
    for (const conv of c1.conversions) {
      assert.equal(conv.from, 1);
      assert.equal(conv.to, 0);
    }
    assert.ok(
      c1.conversions.some((conv) => conv.row === 1 && conv.col === 1),
      'converted the color-1 tile in row 1',
    );
    // Converted candies survive the coloring step itself.
    assert.equal(c1.board[1][1], 0);
    assert.equal(c1.cleared.some((c) => c.row === 1 && c.col === 1), false);
    // Row 1 is now 0,0,0 -> normal match detection on the following cascade.
    assert.ok(matches.length >= 2);
    const c2 = matches[1];
    assert.equal(c2.cascade, 2);
    assert.ok(
      c2.runs.some(
        (run) =>
          run.orientation === 'h' &&
          run.cells.some((c) => c.row === 1 && c.col === 0) &&
          run.cells.some((c) => c.row === 1 && c.col === 1) &&
          run.cells.some((c) => c.row === 1 && c.col === 2),
      ),
      'converted run clears on cascade 2',
    );
  });

  test('tap excludes its own color and breaks ties by lowest color index', () => {
    const rows = base6();
    rows[2][2] = S(COLORING, 0); // color 0 count becomes 7; colors 1,2,3,5 tied at 6
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 2)));
    assert.ok(m.conversions.length > 0);
    assert.ok(m.conversions.every((conv) => conv.from === 1 && conv.to === 0));
    assert.equal(m.conversions.length, 6);
  });

  test('swapped coloring uses the swapped partner color even when another color is more common', () => {
    const rows = base6();
    rows[2][0] = 0;
    rows[2][1] = S(COLORING, 0);
    rows[2][2] = 1;
    rows[2][3] = 0;
    rows[2][4] = 0;
    // Make color 2 the most common other color (8 tiles vs 6 color-1 tiles).
    rows[0][1] = 2;
    rows[3][0] = 2;
    rows[4][5] = 2;
    assert.deepEqual(findMatches(rows), []);
    assert.deepEqual(findSquares(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(2, 1), cell(2, 2)));
    assert.equal(m.activated[0].kind, COLORING);
    assert.ok(m.conversions.length > 0);
    assert.ok(
      m.conversions.every((conv) => conv.from === 1 && conv.to === 0),
      'target is the partner color (1), not the most common color (2)',
    );
    assert.equal(m.conversions.length, 6);
    // Partner tile moved to (2,1) and was converted but not cleared by coloring.
    assert.ok(
      m.conversions.some((conv) => conv.row === 2 && conv.col === 1 && conv.from === 1 && conv.to === 0),
    );
    assert.equal(m.board[2][1], 0);
    // The color-2 tiles stayed color 2.
    assert.equal(m.board[0][1], 2);
  });

  test('conversion preserves special kinds, recolors Mystery/Lucky, and leaves Color Bomb untouched', () => {
    const rows = base6();
    rows[0][1] = S(WRAPPED, 1);
    rows[1][0] = S(MYSTERY, 1);
    rows[0][4] = S(COLOR_BOMB);
    rows[2][2] = S(COLORING, 0);
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 2)));
    assert.equal(m.board[0][1], S(WRAPPED, 0), 'wrapped kind preserved, recolored to 0');
    assert.equal(m.board[1][0], S(MYSTERY, 0), 'mystery recolored to 0');
    assert.equal(m.board[0][4], S(COLOR_BOMB), 'Color Bomb unaffected');
    assert.equal(
      m.conversions.some((conv) => conv.row === 0 && conv.col === 4),
      false,
    );
    assert.equal(m.conversions.some((conv) => conv.from === S(COLOR_BOMB)), false);
  });
});

// ============================================================================
// Mystery & Lucky Candies
// ============================================================================

describe('Mystery and Lucky Candies', () => {
  test('direct tap reveals a Mystery special that survives and does not activate in the same step', () => {
    const rows = base6();
    rows[1][1] = S(MYSTERY, 2);
    const kinds = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const session = sessionForRows(rows, seed);
      const result = tryActivate(session, cell(1, 1));
      assert.equal(result.ok, true);
      const [activateEv, matchEv, fallEv, spawnEv] = result.events;
      assert.equal(activateEv.type, 'activate');
      assert.deepEqual(activateEv.coord, cell(1, 1));
      assert.equal(activateEv.kind, MYSTERY);
      assert.equal(activateEv.value, S(MYSTERY, 2));
      assert.equal(matchEv.type, 'match');
      assert.deepEqual(matchEv.runs, []);
      assert.deepEqual(matchEv.squares, []);
      assert.deepEqual(matchEv.activated, [], 'revealed special must not activate this step');
      assert.deepEqual(matchEv.cleared, [
        { row: 1, col: 1, value: S(MYSTERY, 2) },
      ]);
      assert.equal(matchEv.revealed.length, 1);
      const rev = matchEv.revealed[0];
      assert.equal(rev.row, 1);
      assert.equal(rev.col, 1);
      assert.equal(rev.from, 'mystery');
      assert.ok(MYSTERY_REVEAL_POOL.includes(rev.kind));
      assert.equal(specialKind(rev.value), rev.kind);
      if (rev.kind === COLOR_BOMB) assert.equal(rev.value, S(COLOR_BOMB));
      else assert.equal(tileColor(rev.value), 2);
      assert.equal(matchEv.board[1][1], rev.value, 'revealed special survives at its cell');
      assert.equal(matchEv.gained, 30);
      assert.equal(fallEv.type, 'fall');
      assert.deepEqual(fallEv.movements, []);
      assert.equal(spawnEv.type, 'spawn');
      assert.deepEqual(spawnEv.spawns, []);
      assert.equal(matchEv.cascade, 1);
      assert.equal(session.stats.moves, 1);
      assert.equal(session.stats.score >= 30, true);
      kinds.add(rev.kind);
    }
    assert.deepEqual(Array.from(kinds).sort(), Array.from(MYSTERY_REVEAL_POOL).sort());
  });

  test('Lucky Candy reveals only from its higher-tier pool [colorBomb, coconutWheel, coloring]', () => {
    const rows = base6();
    rows[1][1] = S(LUCKY, 4);
    const kinds = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const session = sessionForRows(rows, seed);
      const result = tryActivate(session, cell(1, 1));
      const m = firstMatch(result);
      assert.equal(m.activated.length, 0);
      assert.equal(m.revealed.length, 1);
      const rev = m.revealed[0];
      assert.equal(rev.from, 'lucky');
      assert.ok(LUCKY_REVEAL_POOL.includes(rev.kind));
      assert.equal(specialKind(rev.value), rev.kind);
      if (rev.kind === COLOR_BOMB) assert.equal(rev.value, S(COLOR_BOMB));
      else assert.equal(tileColor(rev.value), 4);
      assert.equal(m.board[1][1], rev.value);
      assert.equal(m.gained, 30);
      kinds.add(rev.kind);
    }
    assert.deepEqual(Array.from(kinds).sort(), Array.from(LUCKY_REVEAL_POOL).sort());
  });

  test('Mystery cleared by a match reveals instead of being removed', () => {
    const rows = base6();
    rows[1][0] = 1;
    rows[1][1] = S(MYSTERY, 1);
    rows[1][2] = 3;
    rows[2][2] = 1;
    assert.deepEqual(findMatches(rows), []);
    for (let seed = 1; seed <= 15; seed++) {
      const session = sessionForRows(rows, seed);
      const result = trySwap(session, cell(1, 2), cell(2, 2));
      const m = firstMatch(result);
      assert.equal(m.runs.length, 1);
      assert.equal(m.runs[0].length, 3);
      assert.equal(m.cleared.length, 3);
      assert.equal(m.activated.length, 0, 'revealed special does not activate this step');
      assert.equal(m.revealed.length, 1);
      const rev = m.revealed[0];
      assert.equal(rev.row, 1);
      assert.equal(rev.col, 1);
      assert.equal(rev.from, 'mystery');
      assert.equal(m.board[1][1], rev.value, 'source cell holds the revealed special');
      assert.equal(m.board[1][0], null);
      assert.equal(m.board[1][2], null);
      // Source tile is still counted in cleared with its Mystery value.
      const src = m.cleared.find((c) => c.row === 1 && c.col === 1);
      assert.equal(src.value, S(MYSTERY, 1));
    }
  });

  test('Mystery in a blast reveals instead of being removed', () => {
    const rows = base6();
    rows[2][1] = S(STRIPED_ROW, 0);
    rows[2][4] = S(MYSTERY, 3);
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(tryActivate(session, cell(2, 1)));
    assert.equal(m.revealed.length, 1);
    const rev = m.revealed[0];
    assert.equal(rev.row, 2);
    assert.equal(rev.col, 4);
    assert.equal(m.board[2][4], rev.value);
    for (let c = 0; c < 6; c++) {
      if (c !== 4) assert.equal(m.board[2][c], null);
    }
    assert.equal(m.activated.some((a) => a.row === 2 && a.col === 4), false);
  });

  test('Mystery is never chosen as creation pivot when another pivot cell exists', () => {
    const rows = base6();
    rows[1][0] = 1;
    rows[1][1] = 1;
    rows[1][2] = 3;
    rows[1][3] = 1;
    rows[1][4] = S(MYSTERY, 1);
    rows[2][2] = 1;
    assert.deepEqual(findMatches(rows), []);
    const session = sessionForRows(rows, 5);
    const m = firstMatch(trySwap(session, cell(1, 2), cell(2, 2)));
    assert.equal(m.runs[0].length, 5);
    // Swapped cell (1,2) is pivot, not the Mystery at (1,4).
    assert.deepEqual(m.created, [
      { row: 1, col: 2, value: S(COLOR_BOMB), kind: COLOR_BOMB },
    ]);
    assert.equal(m.created[0].row, 1);
    assert.equal(m.created[0].col, 2);
    assert.equal(m.revealed[0].row, 1);
    assert.equal(m.revealed[0].col, 4);
    assert.equal(m.board[1][2], S(COLOR_BOMB));
    assert.equal(m.board[1][4], m.revealed[0].value);
    assert.equal(m.cleared.length, 5);
  });
});

// ============================================================================
// Direct activation API (tryActivate)
// ============================================================================

describe('tryActivate direct activation', () => {
  test('invalid targets are a no-op with { ok:false, events: [] }', () => {
    const rows = base6();
    const session = sessionForRows(rows, 5);
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = { ...session.stats };
    for (const coord of [
      cell(0, 0),
      cell(-1, 0),
      cell(0, -1),
      cell(6, 0),
      cell(0, 6),
      { row: 0.5, col: 0 },
      null,
      undefined,
    ]) {
      const result = tryActivate(session, coord);
      assert.deepEqual(result, { ok: false, events: [] });
      assert.deepEqual(session.board, beforeBoard);
      assert.deepEqual(session.stats, beforeStats);
    }
    assert.throws(() => tryActivate(null, cell(0, 0)), TypeError);
  });

  test('every special kind can be direct-activated with valid events, moves, and scoring', () => {
    const kinds = [
      STRIPED_ROW,
      STRIPED_COL,
      WRAPPED,
      FISH,
      COLOR_BOMB,
      COCONUT_WHEEL,
      COLORING,
      MYSTERY,
      LUCKY,
    ];
    for (const kind of kinds) {
      const rows = base6();
      const value = kind === COLOR_BOMB ? S(COLOR_BOMB) : S(kind, 4); // (2,2) was color 4
      rows[2][2] = value;
      assert.deepEqual(findMatches(rows), [], `${kind} fixture starts match-free`);
      const session = sessionForRows(rows, 5);
      const result = tryActivate(session, cell(2, 2));
      assert.equal(result.ok, true, `${kind} activation ok`);
      const events = result.events;
      assert.equal(events[0].type, 'activate');
      assert.deepEqual(events[0].coord, cell(2, 2));
      assert.equal(events[0].value, value);
      assert.equal(events[0].kind, kind);
      assert.equal(events.at(-1).type, 'score');
      assert.ok(events.some((ev) => ev.type === 'cascade-end'));
      assert.ok(events.some((ev) => ev.type === 'match'));
      const m = firstMatch(result);
      if (isActionSpecial(value)) {
        assert.ok(
          m.activated.some((a) => a.row === 2 && a.col === 2 && a.kind === kind),
          `${kind} activated itself`,
        );
      } else {
        assert.equal(m.revealed.length, 1);
        assert.equal(m.revealed[0].from, kind);
        assert.equal(m.activated.length, 0);
      }
      assert.equal(session.stats.moves, 1);
      assert.ok(session.stats.score > 0);
      assert.ok(session.stats.matches >= 1);
      assert.deepEqual(findMatches(session.board), []);
      assert.deepEqual(findSquares(session.board), []);
      assert.equal(hasValidMove(session.board), true);
      assert.equal(session.board.flat().includes(null), false);
    }
  });
});

// ============================================================================
// Gift cadence (endless adaptation for Mystery / Lucky)
// ============================================================================

describe('gift cadence for Mystery and Lucky Candies', () => {
  function playSeededMove(session, turn, seed) {
    const moves = validMoves(session.board);
    assert.ok(moves.length >= 1);
    const move = moves[(turn * 5 + seed) % moves.length];
    const result = trySwap(session, move.a, move.b);
    assert.equal(result.ok, true, `turn ${turn + 1} move ok`);
    return result;
  }

  test('no gifts on moves 1-4, Mystery at move 5, no gift 6-11, Lucky at move 12', () => {
    const seed = 42;
    const session = createSession({ seed });
    const seen = [];
    let prevBoard = cloneBoard(session.board);
    for (let turn = 0; turn < 12; turn++) {
      const moveNumber = turn + 1;
      const result = playSeededMove(session, turn, seed);
      const gifts = result.events.filter((ev) => ev.type === 'gift');
      seen.push(gifts.map((g) => g.kind));
      if (moveNumber < 5 || (moveNumber > 5 && moveNumber < 10) || (moveNumber > 10 && moveNumber < 12)) {
        assert.deepEqual(gifts, [], `no gift on move ${moveNumber}`);
      }
      if (moveNumber === 5 || moveNumber === 10) {
        assert.equal(gifts.length, 1, `Mystery gift on move ${moveNumber}`);
        assert.equal(gifts[0].kind, 'mystery');
      }
      if (moveNumber === 12) {
        assert.equal(gifts.length, 1, 'Lucky gift on move 12');
        assert.equal(gifts[0].kind, 'lucky');
      }
      for (const gift of gifts) {
        // Immediately before the final score event.
        assert.equal(result.events.at(-1).type, 'score');
        assert.equal(result.events.at(-2), gift);
        assert.equal(gift.kind === 'lucky' ? LUCKY : MYSTERY, specialKind(gift.value));
        const beforeGift = result.events[result.events.indexOf(gift) - 1].board;
        const replaced = beforeGift[gift.row][gift.col];
        assert.ok(Number.isInteger(replaced) && replaced >= 0 && replaced <= 5, 'gift replaces a plain tile');
        assert.equal(tileColor(gift.value), replaced, 'gift keeps the tile color');
        assert.deepEqual(gift.board, session.board);
        assert.deepEqual(findMatches(gift.board), []);
        assert.deepEqual(findSquares(gift.board), []);
        assert.equal(hasValidMove(gift.board), true);
      }
      prevBoard = cloneBoard(session.board);
    }
    assert.deepEqual(seen.slice(0, 5), [[], [], [], [], ['mystery']]);
    assert.deepEqual(seen.slice(5, 11), [[], [], [], [], ['mystery'], []]);
    assert.deepEqual(seen[11], ['lucky']);
    assert.ok(prevBoard.length === 8);
  });

  test('gift placement is deterministic, uses no main session RNG, and scans rotated plain cells', () => {
    // 6x6 fixture with a plain 3-run swap; seed 1 keeps the board playable with
    // a single cascade on move 5 (no reshuffle/reveals/fish to confound counts).
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = 0;
    rows[1][2] = 4;
    rows[2][2] = 0;
    const build = () => {
      const session = createSession({ seed: 1, board: rows.map((r) => r.slice()) });
      session.stats.moves = 4; // next valid swap is move 5
      return session;
    };
    const sA = build();
    let calls = 0;
    const originalRng = sA.rng;
    sA.rng = () => {
      calls += 1;
      return originalRng();
    };
    const resA = trySwap(sA, cell(1, 2), cell(2, 2));
    const giftA = resA.events.find((ev) => ev.type === 'gift');
    assert.ok(giftA, 'move 5 places a Mystery Candy');
    assert.equal(giftA.kind, 'mystery');
    const totalSpawns = resA.events
      .filter((ev) => ev.type === 'spawn')
      .reduce((n, ev) => n + ev.spawns.length, 0);
    assert.equal(
      calls,
      totalSpawns,
      'gift placement consumes no session RNG calls (only refill spawns did)',
    );
    // Scan starts at (moves * 7) % plainCount.
    const boardBeforeGift = resA.events[resA.events.indexOf(giftA) - 1].board;
    const plain = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const v = boardBeforeGift[r][c];
        if (Number.isInteger(v) && v >= 0 && v <= 5) plain.push({ row: r, col: c, color: v });
      }
    }
    const expected = plain[(5 * 7) % plain.length];
    assert.equal(giftA.row, expected.row);
    assert.equal(giftA.col, expected.col);
    assert.equal(tileColor(giftA.value), expected.color);
    // Same seed reproduces the same gift exactly.
    const sB = build();
    const resB = trySwap(sB, cell(1, 2), cell(2, 2));
    assert.deepEqual(resA, resB);
    assert.deepEqual(sA.board, sB.board);
    // Stats do not count gifts as cleared tiles or moves.
    assert.equal(sA.stats.moves, 5);
  });

  test('a reshuffled board still receives its gift before score and remains stable', () => {
    const rows = base6();
    rows[1][0] = 0;
    rows[1][1] = 0;
    rows[1][2] = 4;
    rows[2][2] = 0;
    // Seed 1 with moves=4 leads to a dead board -> reshuffle -> gift.
    const session = createSession({ seed: 1, board: rows.map((r) => r.slice()) });
    session.stats.moves = 4;
    const result = trySwap(session, cell(1, 2), cell(2, 2));
    const types = result.events.map((ev) => ev.type);
    const reshuffleIdx = types.indexOf('reshuffle');
    const giftIdx = types.indexOf('gift');
    const scoreIdx = types.lastIndexOf('score');
    if (reshuffleIdx >= 0) {
      assert.ok(giftIdx > reshuffleIdx, 'gift comes after optional reshuffle');
    }
    assert.ok(giftIdx >= 0 && giftIdx === scoreIdx - 1, 'gift immediately before score');
    const gift = result.events[giftIdx];
    assert.equal(gift.kind, 'mystery');
    assert.deepEqual(gift.board, session.board);
    assert.deepEqual(findMatches(session.board), []);
    assert.deepEqual(findSquares(session.board), []);
    assert.equal(hasValidMove(session.board), true);
  });

  test('ensurePlayable still preserves specials and avoids matching squares', () => {
    const board = deadBoard();
    board[0][0] = S(COLOR_BOMB);
    const session = createSession({ seed: 12, board });
    assert.deepEqual(ensurePlayable(session), [], 'Color Bomb gives a legal move');
    assert.equal(session.board[0][0], S(COLOR_BOMB));
  });
});
