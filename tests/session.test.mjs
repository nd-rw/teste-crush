// Unit tests for js/session.js (PLAN.md Phase B).
// Run with: node --test tests/session.test.mjs
//
// Contract under test
// -------------------
// createSession({ seed, storage, board? }) -> session
//   session.board : 2D array board[row][col] (values 0..5, never null between moves)
//   session.stats : { score, best, moves, matches, largestCascade }
// trySwap(session, a, b) -> { ok, events }
//   Valid swap event order (N >= 1 cascades):
//     swap,
//     [ match{cascade, runs, cleared, gained, score, board},
//       fall{cascade, movements, board},
//       spawn{cascade, spawns, board} ] x N,
//     cascade-end{cascades, gained, score, board},
//     reshuffle?{reason, message, shuffles, board},
//     score{total, best, gained, moves, board}
//   Invalid swap: { ok:false, events:[ revert{a, b, board} ] }
// ensurePlayable(session) -> events ([] if already playable, else [reshuffle])
// BEST_SCORE_KEY -> storage key used for the persisted best score.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  createSession,
  trySwap,
  ensurePlayable,
  BEST_SCORE_KEY,
} from '../js/session.js';

import {
  findMatches,
  findSquares,
  canSwap,
  swapCells,
  validMoves,
  hasValidMove,
  scoreRuns,
} from '../js/engine.js';

import {
  isSpecial,
  specialKind,
  tileColor,
  isActionSpecial,
  encodeSpecial,
} from '../js/specials.js';

import {
  boardFrom,
  cloneBoard,
  deadBoard,
  countValues,
  isStableBoard,
  twoMoveBoard,
} from './helpers.mjs';

// ---------------------------------------------------------------------------
// Local test helpers
// ---------------------------------------------------------------------------

const cell = (row, col) => ({ row, col });

/** Tiny in-memory Storage-like with call counters. Values are stored as strings. */
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  const calls = { getItem: 0, setItem: 0, removeItem: 0 };
  return {
    getItem(key) {
      calls.getItem++;
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      calls.setItem++;
      data.set(key, String(value));
    },
    removeItem(key) {
      calls.removeItem++;
      data.delete(key);
    },
    calls,
    dump() {
      return Object.fromEntries(data);
    },
  };
}

function snapshotStats(session) {
  return { ...session.stats };
}

function assertFullBoard(board, rows, cols) {
  assert.equal(board.length, rows);
  for (const row of board) {
    assert.equal(row.length, cols);
    for (const v of row) {
      assert.ok(Number.isInteger(v) && v >= 0 && v <= 5, `bad tile value ${v}`);
    }
  }
}

function findNonMatchingAdjacent(board) {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[0].length; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const r2 = r + dr;
        const c2 = c + dc;
        if (r2 >= board.length || c2 >= board[0].length) continue;
        const a = cell(r, c);
        const b = cell(r2, c2);
        if (!canSwap(board, a, b)) return { a, b };
      }
    }
  }
  return null;
}

function findEqualAdjacent(board) {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[0].length; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const r2 = r + dr;
        const c2 = c + dc;
        if (r2 >= board.length || c2 >= board[0].length) continue;
        if (board[r][c] === board[r2][c2]) return { a: cell(r, c), b: cell(r2, c2) };
      }
    }
  }
  return null;
}

/** True for a plain 0..5 tile or a valid encoded special tile. */
function isValidTileValue(v) {
  return (Number.isInteger(v) && v >= 0 && v <= 5) || isSpecial(v);
}

function keyOf(cell) {
  return `${cell.row},${cell.col}`;
}

function assertStableSessionBoard(board, label = '') {
  assert.deepEqual(findMatches(board), [], `${label}: no pending matches`);
  assert.deepEqual(findSquares(board), [], `${label}: no pending squares`);
  assert.equal(hasValidMove(board), true, `${label}: has a legal move`);
}

/**
 * Assert the complete event-contract + state invariants for a valid swap, and
 * return a summary that individual tests can make exact assertions on.
 */
function summarizeValidResolution(result, session, beforeStats, beforeBoard, expectedSwap) {
  assert.equal(result.ok, true, 'valid swap must resolve ok');
  const events = result.events;
  const rows = beforeBoard.length;
  const cols = beforeBoard[0].length;

  assert.ok(Array.isArray(events) && events.length >= 6);
  const types = events.map((ev) => ev.type);
  assert.equal(types[0], 'swap');

  // Every event carries its own cloned, full-size board snapshot.
  assert.equal(new Set(events.map((ev) => ev.board)).size, events.length);
  for (const ev of events) {
    assert.notEqual(ev.board, session.board, `${ev.type} board is a snapshot, not session.board`);
    assert.equal(ev.board.length, rows, `${ev.type} board rows`);
    for (const row of ev.board) assert.equal(row.length, cols, `${ev.type} board cols`);
  }

  // --- swap event -----------------------------------------------------------
  const swapEv = events[0];
  if (expectedSwap) {
    assert.deepEqual(swapEv.a, expectedSwap.a);
    assert.deepEqual(swapEv.b, expectedSwap.b);
  }
  assert.ok(Object.keys(swapEv.a).sort().join() === 'col,row');
  assert.ok(Object.keys(swapEv.b).sort().join() === 'col,row');
  const expectedSwapped = cloneBoard(beforeBoard);
  swapCells(expectedSwapped, swapEv.a, swapEv.b);
  assert.deepEqual(swapEv.board, expectedSwapped, 'swap.board shows the tiles after swapping');

  // --- tail structure: cascade-end, [reshuffle], [gift], score ---------------
  const endIdx = types.indexOf('cascade-end');
  assert.ok(endIdx >= 4, 'cascade-end present after at least one match/fall/spawn block');
  assert.equal(types.lastIndexOf('cascade-end'), endIdx, 'exactly one cascade-end');
  const tail = types.slice(endIdx + 1);
  let tailCursor = endIdx + 1;
  let reshuffleEv = null;
  let giftEv = null;
  if (types[tailCursor] === 'reshuffle') {
    reshuffleEv = events[tailCursor];
    tailCursor += 1;
  }
  if (types[tailCursor] === 'gift') {
    giftEv = events[tailCursor];
    tailCursor += 1;
  }
  assert.equal(types[tailCursor], 'score', 'score is the last event');
  assert.equal(tailCursor + 1, events.length, `unexpected tail events: ${tail.join(',')}`);

  // --- cascade blocks -------------------------------------------------------
  const middle = types.slice(1, endIdx);
  assert.ok(middle.length >= 3 && middle.length % 3 === 0, 'middle is match/fall/spawn blocks');
  const cascades = middle.length / 3;

  let totalGained = 0;
  let totalCleared = 0;
  let runningScore = beforeStats.score;
  const matchEvents = [];

  for (let i = 0; i < cascades; i++) {
    const m = events[1 + i * 3];
    const f = events[2 + i * 3];
    const s = events[3 + i * 3];
    assert.equal(m.type, 'match');
    assert.equal(f.type, 'fall');
    assert.equal(s.type, 'spawn');
    assert.equal(m.cascade, i + 1);
    assert.equal(f.cascade, i + 1);
    assert.equal(s.cascade, i + 1);

    // Runs/squares/cleared agree with the board BEFORE this clear.
    const prevBoard = i === 0 ? swapEv.board : events[3 + (i - 1) * 3].board;
    assert.deepEqual(m.runs, findMatches(prevBoard), 'runs are exactly findMatches(preBoard)');
    assert.deepEqual(m.squares, findSquares(prevBoard), 'squares are exactly findSquares(preBoard)');
    for (const field of ['cleared', 'created', 'revealed', 'activated', 'conversions']) {
      assert.ok(Array.isArray(m[field]), `match.${field} is an array`);
    }
    assert.ok(m.cleared.length >= 1, 'every cascade step consumes at least one tile');

    // Reconstruct the expected post-clear board: conversions -> clear -> survivors.
    const expectedBoard = cloneBoard(prevBoard);
    for (const conv of m.conversions) {
      assert.ok(Number.isInteger(conv.row) && Number.isInteger(conv.col));
      assert.ok(isValidTileValue(conv.from) && isValidTileValue(conv.to));
      assert.equal(
        expectedBoard[conv.row][conv.col],
        conv.from,
        `conversion from-value matches board before at ${conv.row},${conv.col}`,
      );
      expectedBoard[conv.row][conv.col] = conv.to;
    }

    const sortedCleared = m.cleared.slice().sort((a, b) => a.row - b.row || a.col - b.col);
    assert.deepEqual(m.cleared, sortedCleared, 'cleared is sorted row-major');
    const clearedKeys = new Set();
    for (const c of m.cleared) {
      assert.ok(Number.isInteger(c.row) && c.row >= 0 && c.row < rows);
      assert.ok(Number.isInteger(c.col) && c.col >= 0 && c.col < cols);
      assert.ok(isValidTileValue(c.value), `cleared value is a valid tile code: ${c.value}`);
      const key = keyOf(c);
      assert.equal(clearedKeys.has(key), false, `cleared is de-duplicated (${key})`);
      clearedKeys.add(key);
    }

    const surviving = new Map();
    const survivingKinds = new Set();
    for (const cr of m.created) {
      const key = keyOf(cr);
      assert.ok(isSpecial(cr.value), 'created value is a special');
      assert.equal(specialKind(cr.value), cr.kind, 'created kind matches encoded value');
      assert.ok(clearedKeys.has(key), 'created pivot is in cleared');
      assert.equal(surviving.has(key), false, 'no duplicate created/revealed cell');
      surviving.set(key, cr.value);
      survivingKinds.add(key);
    }
    for (const rv of m.revealed) {
      const key = keyOf(rv);
      assert.ok(isSpecial(rv.value), 'revealed value is a special');
      assert.equal(specialKind(rv.value), rv.kind, 'revealed kind matches encoded value');
      assert.ok(rv.from === 'mystery' || rv.from === 'lucky', 'revealed.from is mystery|lucky');
      assert.ok(clearedKeys.has(key), 'revealed source is in cleared');
      assert.equal(surviving.has(key), false, 'no duplicate created/revealed cell');
      surviving.set(key, rv.value);
    }

    const activatedKeys = new Set();
    for (const a of m.activated) {
      const key = keyOf(a);
      assert.ok(isActionSpecial(a.value), 'activated tile is an action special');
      assert.equal(specialKind(a.value), a.kind, 'activated kind matches encoded value');
      assert.ok(clearedKeys.has(key), 'activated special is in cleared');
      assert.equal(activatedKeys.has(key), false, 'each special activates at most once per step');
      activatedKeys.add(key);
    }

    // For pure plain steps (no specials involved) cleared carries the pre-board values.
    if (
      m.created.length === 0 &&
      m.revealed.length === 0 &&
      m.activated.length === 0 &&
      m.conversions.length === 0
    ) {
      for (const c of m.cleared) {
        assert.equal(c.value, prevBoard[c.row][c.col], 'cleared carries the removed tile value');
      }
    }

    for (const c of m.cleared) expectedBoard[c.row][c.col] = null;
    for (const [key, value] of surviving) {
      const [r, c] = key.split(',').map(Number);
      expectedBoard[r][c] = value;
    }
    assert.deepEqual(
      m.board,
      expectedBoard,
      'match.board has conversions applied, cleared cells null, and created/revealed specials placed',
    );

    // Scoring: (unique consumed cells * 30 + run bonuses) * cascade.
    let bonus = 0;
    for (const run of m.runs) {
      const len = run.length ?? run.cells.length;
      if (len > 3) bonus += (len - 3) * 20;
    }
    const expectedGained = (m.cleared.length * 30 + bonus) * (i + 1);
    assert.equal(m.gained, expectedGained, 'gained = (cleared*30 + runBonus) * cascade');
    assert.ok(m.gained > 0);
    runningScore += m.gained;
    assert.equal(m.score, runningScore, 'match.score is the cumulative score');
    totalGained += m.gained;
    totalCleared += m.cleared.length;
    matchEvents.push(m);

    // fall + spawn: gravity happened, board is full, spawns fill the top holes.
    assert.ok(Array.isArray(f.movements));
    for (const mv of f.movements) {
      assert.deepEqual(Object.keys(mv).sort(), ['col', 'fromRow', 'toRow', 'value']);
      assert.ok(mv.toRow > mv.fromRow, 'movements only point downward');
      assert.ok(isValidTileValue(mv.value), 'movement value is a valid tile/special code');
    }
    const holes = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (m.board[r][c] === null) holes.push({ row: r, col: c });
      }
    }
    assert.equal(
      holes.length,
      m.cleared.length - m.created.length - m.revealed.length,
      'holes = consumed cells minus surviving created/revealed specials',
    );
    assert.ok(Array.isArray(s.spawns));
    assert.equal(s.spawns.length, holes.length, 'one spawn per hole created by the clear');
    assert.deepEqual(f.board, s.board, 'fall and spawn carry the same post-gravity board');
    assert.equal(f.board.flat().filter((v) => v === null || v === undefined).length, 0, 'no holes after gravity');
    for (const sp of s.spawns) {
      assert.deepEqual(Object.keys(sp).sort(), ['col', 'row', 'value']);
      assert.ok(Number.isInteger(sp.value) && sp.value >= 0 && sp.value <= 5, 'spawned tiles are plain');
      assert.equal(s.board[sp.row][sp.col], sp.value);
    }
    // Spawn positions = the top N rows of every column that had N holes.
    const expectedSpawnPositions = [];
    for (let c = 0; c < cols; c++) {
      let colHoles = 0;
      for (let r = 0; r < rows; r++) if (m.board[r][c] === null) colHoles++;
      for (let r = 0; r < colHoles; r++) expectedSpawnPositions.push(`${r},${c}`);
    }
    const actualSpawnPositions = s.spawns.map((sp) => `${sp.row},${sp.col}`).sort();
    assert.deepEqual(actualSpawnPositions, expectedSpawnPositions.sort());

    // The subsequent cascade's runs/squares must be exactly on this board.
    if (i + 1 < cascades) {
      const next = events[1 + (i + 1) * 3];
      assert.deepEqual(next.runs, findMatches(s.board), 'next cascade runs match the post-gravity board');
      assert.deepEqual(next.squares, findSquares(s.board), 'next cascade squares match the post-gravity board');
    }
  }

  // --- cascade-end ----------------------------------------------------------
  const end = events[endIdx];
  assert.equal(end.cascades, cascades);
  assert.equal(end.gained, totalGained);
  assert.equal(end.score, session.stats.score);
  assert.deepEqual(end.board, events[endIdx - 1].board, 'cascade-end matches last spawn board');
  assert.deepEqual(findMatches(end.board), [], 'no matches remain after the last cascade');
  assert.deepEqual(findSquares(end.board), [], 'no squares remain after the last cascade');
  if (!reshuffleEv) {
    assert.equal(hasValidMove(end.board), true, 'playable after cascades when no reshuffle follows');
  }

  // --- reshuffle (optional) -------------------------------------------------
  if (reshuffleEv) {
    assert.equal(reshuffleEv.reason, 'no-moves');
    assert.equal(typeof reshuffleEv.message, 'string');
    assert.ok(reshuffleEv.message.length > 0, 'friendly message for UI');
    assert.match(reshuffleEv.message, /shuffl/i);
    assert.equal(reshuffleEv.shuffles, 1);
    assertStableSessionBoard(reshuffleEv.board, 'after reshuffle');
  }

  // --- gift cadence (optional) ----------------------------------------------
  const movesAfter = beforeStats.moves + 1;
  const expectedGiftKind =
    movesAfter % 12 === 0 ? 'lucky' : movesAfter % 5 === 0 ? 'mystery' : null;
  const boardBeforeGift = reshuffleEv ? reshuffleEv.board : end.board;
  const hasPlainTile = boardBeforeGift.flat().some((v) => Number.isInteger(v) && v >= 0 && v <= 5);
  if (expectedGiftKind && hasPlainTile) {
    assert.ok(giftEv, `gift expected on move ${movesAfter} (${expectedGiftKind})`);
  }
  if (!expectedGiftKind) {
    assert.equal(giftEv, null, `no gift expected on move ${movesAfter}`);
  }
  if (giftEv) {
    assert.equal(giftEv.kind, expectedGiftKind);
    assert.ok(Number.isInteger(giftEv.row) && giftEv.row >= 0 && giftEv.row < rows);
    assert.ok(Number.isInteger(giftEv.col) && giftEv.col >= 0 && giftEv.col < cols);
    assert.equal(specialKind(giftEv.value), giftEv.kind, 'gift value encodes the gift kind');
    const plainBefore = boardBeforeGift[giftEv.row][giftEv.col];
    assert.ok(
      Number.isInteger(plainBefore) && plainBefore >= 0 && plainBefore <= 5,
      'gift replaces a plain tile',
    );
    assert.equal(tileColor(giftEv.value), plainBefore, 'gift keeps the replaced tile color');
    assert.deepEqual(giftEv.board, session.board, 'gift.board is the final board');
    assertStableSessionBoard(giftEv.board, 'after gift');
    if (reshuffleEv) {
      const expectedAfterGift = cloneBoard(reshuffleEv.board);
      expectedAfterGift[giftEv.row][giftEv.col] = giftEv.value;
      assert.deepEqual(session.board, expectedAfterGift);
    }
  }
  if (reshuffleEv && !giftEv) {
    assert.deepEqual(session.board, reshuffleEv.board);
  }

  // --- score event ----------------------------------------------------------
  const scoreEv = events[events.length - 1];
  assert.equal(scoreEv.type, 'score');
  assert.equal(scoreEv.total, session.stats.score);
  assert.equal(scoreEv.best, session.stats.best);
  assert.equal(scoreEv.gained, totalGained);
  assert.equal(scoreEv.moves, session.stats.moves);
  assert.deepEqual(scoreEv.board, session.board);

  // --- state invariants -----------------------------------------------------
  assert.equal(session.stats.score, beforeStats.score + totalGained);
  assert.equal(session.stats.moves, beforeStats.moves + 1, 'a valid move counts exactly one move');
  assert.equal(session.stats.matches, beforeStats.matches + totalCleared);
  assert.equal(session.stats.largestCascade, Math.max(beforeStats.largestCascade, cascades));
  assert.equal(session.stats.best, Math.max(beforeStats.best, session.stats.score));
  assertStableSessionBoard(session.board, 'session board after move');

  // Every non-match board snapshot is a complete, null-free board.
  for (const ev of events) {
    if (ev.type === 'match') continue;
    assert.equal(
      ev.board.flat().filter((v) => v === null || v === undefined).length,
      0,
      `${ev.type} board is full`,
    );
  }

  return {
    cascades,
    totalGained,
    totalCleared,
    matchEvents,
    events,
    end,
    scoreEvent: scoreEv,
    reshuffled: Boolean(reshuffleEv),
    gift: giftEv,
  };
}

function assertSingleRevert(result, session, a, b) {
  assert.equal(result.ok, false);
  assert.equal(Array.isArray(result.events), true);
  assert.equal(result.events.length, 1, 'invalid swap emits exactly one event');
  const ev = result.events[0];
  assert.equal(ev.type, 'revert');
  assert.deepEqual(ev.a, a);
  assert.deepEqual(ev.b, b);
  assert.deepEqual(ev.board, session.board, 'revert carries the unchanged board snapshot');
  assert.notEqual(ev.board, session.board, 'snapshot is a clone');
}

// Seeded 4x4 fixture: no initial matches; swapping (2,2)<->(3,2) makes row 2
// cols 0..2 a horizontal 0-run. Gravity then drops vertical pairs that were
// sitting above the cleared row, so the refill cascades for several seeds:
//   seed 3  -> 2 plain cascades, +270, ends in a dead board (triggers reshuffle)
//   seed 9  -> 3 cascades, +720 (cascade 3 clears a run + 2x2 square -> Fish)
//   seed 11 -> 4 cascades, +1020 (cascade 2 L-shape creates a Wrapped at (0,2))
const CASCADE_ROWS = [
  '4531',
  '4532',
  '0014',
  '1205',
];
const CASCADE_SWAP = { a: cell(2, 2), b: cell(3, 2) };

const cascadeSession = (seed, storage = memoryStorage()) =>
  createSession({ seed, storage, board: boardFrom(CASCADE_ROWS) });

// ============================================================================
// createSession
// ============================================================================

describe('createSession', () => {
  test('new session: zeroed stats, playable default 8x8 board, best 0 without storage', () => {
    const session = createSession({ seed: 12345 });
    assert.deepEqual(session.stats, {
      score: 0,
      best: 0,
      moves: 0,
      matches: 0,
      largestCascade: 0,
    });
    assertFullBoard(session.board, 8, 8);
    assert.deepEqual(findMatches(session.board), []);
    assert.equal(hasValidMove(session.board), true);
    assert.equal(session.seed, 12345);
  });

  test('is deterministic for the same seed and varies across seeds', () => {
    const a = createSession({ seed: 42 });
    const b = createSession({ seed: 42 });
    assert.deepEqual(a.board, b.board);
    assert.notEqual(a.board, b.board);

    const boards = new Set();
    for (let seed = 1; seed <= 10; seed++) {
      const s = createSession({ seed });
      boards.add(JSON.stringify(s.board));
    }
    assert.ok(boards.size >= 9, `expected varied boards, got ${boards.size}/10`);
  });

  test('works with no arguments at all (default random seed, no storage)', () => {
    const session = createSession();
    assert.deepEqual(session.stats, { score: 0, best: 0, moves: 0, matches: 0, largestCascade: 0 });
    assertFullBoard(session.board, 8, 8);
    assert.ok(isStableBoard(session.board));
    assert.ok(Number.isInteger(session.seed));
  });

  test('loads best score from injected storage', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '420' });
    const session = createSession({ seed: 1, storage });
    assert.equal(session.stats.score, 0);
    assert.equal(session.stats.best, 420);
    assert.ok(storage.calls.getItem >= 1);
    assert.equal(storage.calls.setItem, 0, 'creating a session never writes storage');
  });

  test('accepts a custom board fixture, cloning it and keeping its dimensions', () => {
    const fixture = twoMoveBoard();
    const original = cloneBoard(fixture);
    const session = createSession({ seed: 5, storage: memoryStorage(), board: fixture });

    assert.equal(session.board.length, 5);
    for (const row of session.board) assert.equal(row.length, 6);
    assert.deepEqual(session.board, original);
    assert.notEqual(session.board, fixture);
    assert.notEqual(session.board[0], fixture[0]);
    assert.deepEqual(session.stats, { score: 0, best: 0, moves: 0, matches: 0, largestCascade: 0 });

    // Mutating the caller's fixture afterwards must not affect the session.
    fixture[0][0] = 5;
    assert.deepEqual(session.board, original);
  });

  test('rejects malformed custom boards', () => {
    assert.throws(() => createSession({ seed: 1, board: [] }), TypeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [0]] }), TypeError);
    // 6 and 7 are gaps; 33..37 are invalid Color Bomb color slots.
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, 6]] }), RangeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, 7]] }), RangeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, 33]] }), RangeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, 62]] }), RangeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, -1]] }), RangeError);
    assert.throws(() => createSession({ seed: 1, board: [[0, 1], [1, 2.5]] }), TypeError);
  });
});

// ============================================================================
// Invalid swaps
// ============================================================================

describe('trySwap invalid swaps', () => {
  test('non-adjacent swap: ok:false, single revert{a,b}, stats and board untouched', () => {
    const session = createSession({ seed: 7, storage: memoryStorage() });
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const a = cell(0, 0);
    const b = cell(2, 2);
    const result = trySwap(session, a, b);

    assertSingleRevert(result, session, a, b);
    assert.deepEqual(session.board, beforeBoard);
    assert.deepEqual(session.stats, beforeStats);
  });

  test('adjacent swap that makes no match: ok:false, single revert, nothing consumed', () => {
    const session = createSession({ seed: 7, storage: memoryStorage() });
    const pair = findNonMatchingAdjacent(session.board);
    assert.ok(pair, 'fixture should contain a non-matching adjacent pair');
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const result = trySwap(session, pair.a, pair.b);

    assertSingleRevert(result, session, pair.a, pair.b);
    assert.deepEqual(session.board, beforeBoard);
    assert.deepEqual(session.stats, beforeStats);
  });

  test('diagonal, same-cell and out-of-bounds swaps are rejected with a single revert', () => {
    const session = createSession({ seed: 7, storage: memoryStorage() });
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const cases = [
      [cell(1, 1), cell(2, 2)], // diagonal
      [cell(3, 3), cell(3, 3)], // same cell
      [cell(0, 0), cell(-1, 0)], // out of bounds
      [cell(7, 7), cell(7, 8)],
      [cell(0, 0), cell(10, 10)],
    ];
    for (const [a, b] of cases) {
      assertSingleRevert(trySwap(session, a, b), session, a, b);
    }
    assert.deepEqual(session.board, beforeBoard);
    assert.deepEqual(session.stats, beforeStats);
  });

  test('swapping two equal-valued adjacent tiles is invalid (no board change, no match)', () => {
    const session = createSession({ seed: 7, storage: memoryStorage() });
    const pair = findEqualAdjacent(session.board);
    assert.ok(pair, 'fixture should contain an equal-valued adjacent pair');
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const result = trySwap(session, pair.a, pair.b);
    assertSingleRevert(result, session, pair.a, pair.b);
    assert.deepEqual(session.board, beforeBoard);
    assert.deepEqual(session.stats, beforeStats);
  });

  test('invalid swaps do not write storage or consume RNG state', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '50' });
    const a = createSession({ seed: 99, storage });
    const b = createSession({ seed: 99, storage });

    const invalid = trySwap(a, cell(0, 0), cell(2, 2));
    assert.equal(invalid.ok, false);
    assert.equal(storage.calls.setItem, 0);
    assert.equal(a.stats.best, 50);

    // Both sessions must produce identical resolutions of the same legal move.
    const move = validMoves(a.board)[0];
    const beforeA = snapshotStats(a);
    const beforeB = snapshotStats(b);
    const beforeBoardA = cloneBoard(a.board);
    const beforeBoardB = cloneBoard(b.board);
    const resultA = trySwap(a, move.a, move.b);
    const resultB = trySwap(b, move.a, move.b);
    assert.deepEqual(resultA, resultB);
    summarizeValidResolution(resultA, a, beforeA, beforeBoardA, move);
    assert.deepEqual(a.board, b.board);
    assert.deepEqual(a.stats, b.stats);
    summarizeValidResolution(resultB, b, beforeB, beforeBoardB, move);
  });

  test('revert event board is a fresh clone on every invalid attempt', () => {
    const session = createSession({ seed: 3, storage: memoryStorage() });
    const r1 = trySwap(session, cell(0, 0), cell(0, 4));
    const r2 = trySwap(session, cell(0, 0), cell(0, 4));
    assert.notEqual(r1.events[0].board, r2.events[0].board);
    assert.deepEqual(r1.events[0].board, r2.events[0].board);
    assert.deepEqual(r1.events[0].board, session.board);
  });
});

// ============================================================================
// Valid swaps (default seeded 8x8 board)
// ============================================================================

describe('trySwap valid swaps', () => {
  test('a seeded legal swap resolves with the full event sequence and stats', () => {
    const session = createSession({ seed: 42, storage: memoryStorage() });
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);
    const move = validMoves(session.board)[0];

    const result = trySwap(session, move.a, move.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, move);

    assert.equal(session.stats.moves, 1);
    assert.equal(session.stats.score, summary.totalGained);
    assert.ok(session.stats.score >= 90, 'at least one 3-run cleared');
    assert.equal(session.stats.matches, summary.totalCleared);
    assert.ok(summary.events[0].board[0].length === 8);
  });

  test('a second valid swap adds score, increments moves once, and keeps the board playable', () => {
    const session = createSession({ seed: 42, storage: memoryStorage() });
    const firstMove = validMoves(session.board)[0];
    const firstBeforeStats = snapshotStats(session);
    const firstBeforeBoard = cloneBoard(session.board);
    const firstResult = trySwap(session, firstMove.a, firstMove.b);
    summarizeValidResolution(firstResult, session, firstBeforeStats, firstBeforeBoard, firstMove);

    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);
    const secondMove = validMoves(session.board)[0];
    assert.ok(secondMove, 'board still has a legal move');

    const result = trySwap(session, secondMove.a, secondMove.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, secondMove);

    assert.equal(session.stats.moves, 2);
    assert.ok(session.stats.score > beforeStats.score, 'score never decreases on valid swaps');
    assert.equal(session.stats.score, beforeStats.score + summary.totalGained);
  });

  test('handles a custom non-8x8 fixture board', () => {
    const fixture = twoMoveBoard();
    const session = createSession({ seed: 4, storage: memoryStorage(), board: fixture });
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);
    const move = validMoves(session.board)[0];

    const result = trySwap(session, move.a, move.b);
    summarizeValidResolution(result, session, beforeStats, beforeBoard, move);
    assert.equal(session.board.length, 5);
    for (const row of session.board) assert.equal(row.length, 6);
    assert.equal(session.stats.moves, 1);
  });

  test('event board snapshots are independent clones; mutating them never affects the session', () => {
    const session = createSession({ seed: 9, storage: memoryStorage(), board: boardFrom(CASCADE_ROWS) });
    const beforeStats = snapshotStats(session);
    const beforeBoard = cloneBoard(session.board);
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, CASCADE_SWAP);

    const finalBoard = cloneBoard(session.board);
    const finalStats = snapshotStats(session);

    // Scribble over every historical snapshot.
    for (const ev of summary.events) {
      ev.board[0][0] = 99;
      if (ev.runs && ev.runs[0].cells.length) ev.runs[0].cells[0].row = 99;
      if (ev.cleared && ev.cleared.length) ev.cleared[0].row = 99;
      if (ev.spawns && ev.spawns.length) ev.spawns[0].value = 99;
      if (ev.movements && ev.movements.length) ev.movements[0].value = 99;
    }

    assert.deepEqual(session.board, finalBoard, 'session board is insulated from event snapshots');
    assert.deepEqual(session.stats, finalStats);
  });
});

// ============================================================================
// Cascades
// ============================================================================

describe('trySwap cascades', () => {
  test('cascade fixture is a legal swap with no initial matches', () => {
    const board = boardFrom(CASCADE_ROWS);
    assert.deepEqual(findMatches(board), []);
    assert.equal(canSwap(board, CASCADE_SWAP.a, CASCADE_SWAP.b), true);
  });

  test('seed 9 chains 3 cascades; the third clears a run + 2x2 square and creates a Fish', () => {
    const session = cascadeSession(9);
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, CASCADE_SWAP);

    assert.deepEqual(
      summary.events.map((ev) => ev.type),
      [
        'swap',
        'match', 'fall', 'spawn',
        'match', 'fall', 'spawn',
        'match', 'fall', 'spawn',
        'cascade-end',
        'score',
      ],
    );
    assert.equal(summary.cascades, 3);
    assert.deepEqual(summary.matchEvents.map((m) => m.cascade), [1, 2, 3]);
    // Cascade 1: plain 3-run -> 90. Cascade 2: plain 3-run -> 180.
    // Cascade 3: v3 run + a 2x2 square of the same color share cells -> 5 unique
    // consumed cells * 30 * 3 = 450, creating a Fish at the square top-left (1,0).
    assert.deepEqual(summary.matchEvents.map((m) => m.gained), [90, 180, 450]);
    assert.equal(summary.matchEvents[2].cleared.length, 5);
    assert.equal(summary.matchEvents[2].squares.length, 1);
    assert.deepEqual(summary.matchEvents[2].created, [
      { row: 1, col: 0, value: encodeSpecial('fish', 4), kind: 'fish' },
    ]);
    assert.equal(summary.totalGained, 720);
    assert.equal(summary.totalCleared, 11);
    assert.equal(summary.reshuffled, false);

    assert.deepEqual(session.stats, {
      score: 720,
      best: 720,
      moves: 1,
      matches: 11,
      largestCascade: 3,
    });
    assert.equal(summary.end.score, 720);
    assert.equal(summary.end.gained, 720);
    assert.equal(summary.scoreEvent.total, 720);
    assert.equal(summary.scoreEvent.best, 720);
  });

  test('seed 11 chains 4 cascades; the L intersection creates a Wrapped Candy during the cascade', () => {
    const session = cascadeSession(11);
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, CASCADE_SWAP);

    assert.equal(summary.cascades, 4);
    assert.deepEqual(summary.matchEvents.map((m) => m.cascade), [1, 2, 3, 4]);

    // Cascade 1: plain 3-run -> 90.
    assert.equal(summary.matchEvents[0].runs.length, 1);
    assert.equal(summary.matchEvents[0].created.length, 0);
    assert.equal(summary.matchEvents[0].gained, 90);
    // Cascade 2: L intersection of h3 + v3 (5 unique cells) -> 150 * 2 = 300
    // and creates ONE Wrapped Candy at the intersection (0,2).
    assert.equal(summary.matchEvents[1].runs.length, 2);
    assert.equal(summary.matchEvents[1].cleared.length, 5);
    assert.equal(summary.matchEvents[1].gained, 300);
    assert.deepEqual(summary.matchEvents[1].created, [
      { row: 0, col: 2, value: encodeSpecial('wrapped', 3), kind: 'wrapped' },
    ]);
    assert.equal(summary.matchEvents[1].board[0][2], encodeSpecial('wrapped', 3));
    assert.equal(summary.matchEvents[1].board[0][0], null);
    // The surviving Wrapped occupies a gravity cell, changing the later refills.
    assert.equal(summary.matchEvents[2].gained, 270);
    assert.equal(summary.matchEvents[3].gained, 360);

    assert.deepEqual(summary.matchEvents.map((m) => m.gained), [90, 300, 270, 360]);
    assert.equal(summary.totalGained, 1020);
    assert.equal(summary.totalCleared, 14);
    assert.deepEqual(session.stats, {
      score: 1020,
      best: 1020,
      moves: 1,
      matches: 14,
      largestCascade: 4,
    });
  });

  test('same seed and same fixture reproduce identical events and state; different seed diverges', () => {
    const a = cascadeSession(9);
    const b = cascadeSession(9);
    const resultA = trySwap(a, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const resultB = trySwap(b, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.deepEqual(resultA, resultB);
    assert.deepEqual(a.board, b.board);
    assert.deepEqual(a.stats, b.stats);

    const c = cascadeSession(7);
    const resultC = trySwap(c, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.notDeepEqual(resultC.events, resultA.events, 'different seed refills differently');
    summarizeValidResolution(
      resultC,
      c,
      { score: 0, best: 0, moves: 0, matches: 0, largestCascade: 0 },
      boardFrom(CASCADE_ROWS),
      CASCADE_SWAP,
    );
    assert.equal(c.stats.score, 90, 'seed 7 stops after the first cascade');
    assert.equal(c.stats.largestCascade, 1);
  });

  test('cascade scoring sums to the engine scoreRuns of each match event (seed 1)', () => {
    const session = cascadeSession(1);
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, CASCADE_SWAP);
    assert.equal(summary.cascades, 2);
    assert.equal(summary.totalGained, 270);
    assert.equal(
      summary.totalGained,
      summary.matchEvents.reduce((sum, m) => sum + scoreRuns(m.runs, m.cascade), 0),
    );
  });
});

// ============================================================================
// Dead boards & reshuffle
// ============================================================================

describe('dead board handling', () => {
  test('seed 3 resolves 2 cascades into a dead board and auto-reshuffles before score', () => {
    const storage = memoryStorage();
    const session = cascadeSession(3, storage);
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, CASCADE_SWAP);

    assert.equal(summary.cascades, 2);
    assert.equal(summary.totalGained, 270);
    assert.equal(summary.totalCleared, 6);
    assert.equal(summary.reshuffled, true);
    assert.deepEqual(
      summary.events.map((ev) => ev.type),
      [
        'swap',
        'match', 'fall', 'spawn',
        'match', 'fall', 'spawn',
        'cascade-end',
        'reshuffle',
        'score',
      ],
    );

    const reshuffle = summary.events[summary.events.length - 2];
    assert.equal(reshuffle.type, 'reshuffle');
    assert.equal(reshuffle.reason, 'no-moves');
    assert.equal(typeof reshuffle.message, 'string');
    assert.ok(reshuffle.message.length > 0);
    assert.match(reshuffle.message, /shuffl/i);
    assert.equal(reshuffle.shuffles, 1);
    assert.equal(reshuffle.board.length, 4);
    for (const row of reshuffle.board) assert.equal(row.length, 4);
    assert.ok(isStableBoard(reshuffle.board), 'new board has no matches and at least one legal move');
    assert.deepEqual(session.board, reshuffle.board);
    assert.ok(validMoves(session.board).length >= 1);

    // Score preserved through the reshuffle; best persisted.
    assert.deepEqual(session.stats, {
      score: 270,
      best: 270,
      moves: 1,
      matches: 6,
      largestCascade: 2,
    });
    assert.equal(storage.getItem(BEST_SCORE_KEY), '270');
    assert.equal(summary.scoreEvent.total, 270);
    assert.equal(summary.scoreEvent.best, 270);

    // The reshuffled board is really playable.
    const next = validMoves(session.board)[0];
    const before2 = snapshotStats(session);
    const beforeBoard2 = cloneBoard(session.board);
    const result2 = trySwap(session, next.a, next.b);
    summarizeValidResolution(result2, session, before2, beforeBoard2, next);
    assert.equal(session.stats.score, 270 + result2.events.find((e) => e.type === 'score').gained);
  });

  test('dead-board reshuffle is deterministic for the same seed and fixture', () => {
    const a = cascadeSession(3);
    const b = cascadeSession(3);
    const resultA = trySwap(a, CASCADE_SWAP.a, CASCADE_SWAP.b);
    const resultB = trySwap(b, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.deepEqual(resultA, resultB);
    assert.deepEqual(a.board, b.board);
    assert.deepEqual(a.stats, b.stats);
  });

  test('ensurePlayable reshuffles a dead board into a stable, playable board', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '75' });
    const session = createSession({ seed: 77, storage, board: deadBoard() });
    const beforeBoard = cloneBoard(session.board);
    const beforeStats = snapshotStats(session);

    assert.equal(hasValidMove(session.board), false, 'fixture starts dead');
    assert.deepEqual(findMatches(session.board), []);

    const events = ensurePlayable(session);
    assert.ok(Array.isArray(events));
    assert.equal(events.length, 1);
    const ev = events[0];
    assert.equal(ev.type, 'reshuffle');
    assert.equal(ev.reason, 'no-moves');
    assert.equal(typeof ev.message, 'string');
    assert.ok(ev.message.length > 0, 'friendly UI-usable message');
    assert.match(ev.message, /shuffl/i);
    assert.equal(ev.shuffles, 1);

    assertFullBoard(ev.board, 8, 8);
    assertFullBoard(session.board, 8, 8);
    assert.deepEqual(ev.board, session.board);
    assert.notEqual(ev.board, session.board, 'event carries a snapshot');
    assert.notDeepEqual(session.board, beforeBoard);
    assert.ok(isStableBoard(session.board), 'no matches and has a legal move after reshuffle');
    assert.ok(validMoves(session.board).length >= 1);
    // Tile multiset is preserved when a valid permutation exists.
    assert.deepEqual(countValues(session.board), countValues(beforeBoard));

    // Stats (including best loaded from storage) survive untouched.
    assert.deepEqual(session.stats, beforeStats);
    assert.equal(session.stats.best, 75);
    assert.equal(storage.calls.setItem, 0);

    // And the board can immediately be played again.
    const move = validMoves(session.board)[0];
    const result = trySwap(session, move.a, move.b);
    assert.equal(result.ok, true);
  });

  test('ensurePlayable is deterministic and leaves an already-playable board alone', () => {
    const a = createSession({ seed: 77, storage: memoryStorage(), board: deadBoard() });
    const b = createSession({ seed: 77, storage: memoryStorage(), board: deadBoard() });
    assert.deepEqual(ensurePlayable(a), ensurePlayable(b));
    assert.deepEqual(a.board, b.board);

    const before = cloneBoard(a.board);
    assert.deepEqual(ensurePlayable(a), [], 'no event when board is already playable');
    assert.deepEqual(a.board, before);
  });

  test('ensurePlayable preserves accumulated score, best and move stats', () => {
    const storage = memoryStorage();
    const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.equal(result.ok, true);
    const scored = snapshotStats(session);
    assert.equal(scored.score, 720);
    assert.equal(scored.moves, 1);

    // Force a dead position mid-session.
    session.board = deadBoard();
    const events = ensurePlayable(session);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'reshuffle');
    assert.ok(isStableBoard(session.board));
    assert.deepEqual(session.stats, scored, 'score/best/move stats preserved through reshuffle');
    assert.equal(storage.getItem(BEST_SCORE_KEY), '720');
  });
});

// ============================================================================
// Best score persistence
// ============================================================================

describe('best score persistence', () => {
  test('BEST_SCORE_KEY is the exported storage key', () => {
    assert.equal(typeof BEST_SCORE_KEY, 'string');
    assert.ok(BEST_SCORE_KEY.length > 0);
    assert.equal(BEST_SCORE_KEY, 'teste-crush.best');
  });

  test('a new best is written to storage and restored by a new session', () => {
    const storage = memoryStorage();
    const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });

    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.equal(session.stats.score, 720);
    assert.equal(session.stats.best, 720);
    assert.equal(storage.getItem(BEST_SCORE_KEY), '720');
    assert.equal(storage.calls.setItem, 1);
    const scoreEv = result.events[result.events.length - 1];
    assert.equal(scoreEv.best, 720);

    // Reload: a fresh session with the same storage restores best, not score.
    const reloaded = createSession({ seed: 1, storage });
    assert.equal(reloaded.stats.score, 0);
    assert.equal(reloaded.stats.best, 720);
    assert.equal(reloaded.stats.moves, 0);
    assert.ok(isStableBoard(reloaded.board));
  });

  test('scores below best do not overwrite it (in memory or in storage)', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '100000000' });
    const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });
    assert.equal(session.stats.best, 100000000);

    const before = cloneBoard(session.board);
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.equal(result.ok, true);
    assert.equal(session.stats.score, 720);
    assert.equal(session.stats.best, 100000000);
    assert.equal(storage.getItem(BEST_SCORE_KEY), '100000000');
    assert.equal(storage.calls.setItem, 0);
    const scoreEv = result.events[result.events.length - 1];
    assert.equal(scoreEv.total, 720);
    assert.equal(scoreEv.best, 100000000);

    // A second move also stays below the stored best.
    const move = validMoves(session.board)[0];
    const result2 = trySwap(session, move.a, move.b);
    assert.equal(result2.ok, true);
    assert.ok(session.stats.score > 720);
    assert.ok(session.stats.score < 100000000);
    assert.equal(session.stats.best, 100000000);
    assert.equal(storage.getItem(BEST_SCORE_KEY), '100000000');
    assert.equal(storage.calls.setItem, 0);
    assert.ok(before.length === 4);
  });

  test('beating a stored best updates best and storage', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '100' });
    const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.equal(session.stats.score, 720);
    assert.equal(session.stats.best, 720);
    assert.equal(storage.getItem(BEST_SCORE_KEY), '720');
    assert.equal(storage.calls.setItem, 1);
    assert.equal(result.events.at(-1).best, 720);
  });

  test('every strictly improving move persists the new best; invalid swaps never write', () => {
    const storage = memoryStorage();
    const session = createSession({ seed: 42, storage });
    let writes = 0;

    for (let i = 0; i < 4; i++) {
      const invalid = trySwap(session, cell(0, 0), cell(0, 5));
      assert.equal(invalid.ok, false);
      assert.equal(storage.calls.setItem, writes, 'invalid swap must not write storage');

      const move = validMoves(session.board)[0];
      const beforeScore = session.stats.score;
      const result = trySwap(session, move.a, move.b);
      assert.equal(result.ok, true);
      assert.ok(session.stats.score > beforeScore);
      writes++;
      assert.equal(storage.calls.setItem, writes);
      assert.equal(storage.getItem(BEST_SCORE_KEY), String(session.stats.score));
      assert.equal(session.stats.best, session.stats.score);
      assert.equal(result.events.at(-1).best, session.stats.score);
    }
    assert.equal(session.stats.moves, 4);
  });

  test('malformed stored values are sanitized to 0', () => {
    const badValues = ['abc', '', '   ', '-40', '3.7', '1e3', '12abc', 'Infinity', 'NaN', 'null', '0x10', '9007199254740993'];
    for (const bad of badValues) {
      const storage = memoryStorage({ [BEST_SCORE_KEY]: bad });
      const session = createSession({ seed: 1, storage });
      assert.equal(session.stats.best, 0, `stored ${JSON.stringify(bad)} should sanitize to 0`);
    }

    // Non-string / unusual getItem return values.
    for (const bad of [null, undefined, NaN, Infinity, -5, 3.7, {}, [], true, false]) {
      const storage = { getItem: () => bad, setItem: () => {} };
      const session = createSession({ seed: 1, storage });
      assert.equal(session.stats.best, 0, `returned ${String(bad)} should sanitize to 0`);
    }

    // Well-formed alternatives.
    const goodCases = [
      ['  250  ', 250],
      ['0', 0],
      ['007', 7],
      ['540', 540],
      [250, 250],
      [0, 0],
    ];
    for (const [raw, expected] of goodCases) {
      const storage = { getItem: () => raw, setItem: () => {} };
      const session = createSession({ seed: 1, storage });
      assert.equal(session.stats.best, expected, `raw ${JSON.stringify(raw)} -> ${expected}`);
    }
  });

  test('missing, partial or throwing storage behaves sensibly', () => {
    const storages = [
      undefined,
      null,
      {},
      { getItem: null, setItem: null },
      { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } },
      { getItem: () => { throw new Error('denied'); } },
    ];
    for (const storage of storages) {
      const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });
      assert.equal(session.stats.best, 0);
      const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
      assert.equal(result.ok, true, 'a broken storage must never break gameplay');
      assert.equal(session.stats.score, 720);
      assert.equal(session.stats.best, 720, 'best still tracks in memory');
      assert.equal(result.events.at(-1).best, 720);
    }
  });

  test('a throwing setItem leaves best updated in memory and does not break the move', () => {
    const storage = {
      getItem: () => null,
      setItem() {
        throw new Error('quota exceeded');
      },
    };
    const session = createSession({ seed: 9, storage, board: boardFrom(CASCADE_ROWS) });
    const result = trySwap(session, CASCADE_SWAP.a, CASCADE_SWAP.b);
    assert.equal(result.ok, true);
    assert.equal(session.stats.score, 720);
    assert.equal(session.stats.best, 720);
    assert.equal(result.events.at(-1).best, 720);
  });
});

// ============================================================================
// Endless invariant
// ============================================================================

describe('endless invariant', () => {
  test('60 seeded legal swaps (3 seeds x 20) always leave a stable, playable board', () => {
    const seeds = [1, 7, 42];
    let totalSwaps = 0;

    for (const seed of seeds) {
      const storage = memoryStorage();
      const session = createSession({ seed, storage });
      let previousScore = 0;
      let previousMatches = 0;
      let previousLargest = 0;

      for (let turn = 0; turn < 20; turn++) {
        const beforeStats = snapshotStats(session);
        const beforeBoard = cloneBoard(session.board);

        // Invariants before the move.
        assert.deepEqual(findMatches(session.board), [], `seed ${seed} turn ${turn}: no pending matches`);
        assert.equal(hasValidMove(session.board), true, `seed ${seed} turn ${turn}: has a legal move`);
        assert.equal(session.stats.score, previousScore);
        assert.equal(session.stats.matches, previousMatches);
        assert.equal(session.stats.largestCascade, previousLargest);
        assert.equal(session.stats.moves, turn);

        const moves = validMoves(session.board);
        assert.ok(moves.length >= 1);
        // Deterministic but varied move choice.
        const move = moves[(turn * 5 + seed) % moves.length];
        const result = trySwap(session, move.a, move.b);
        assert.equal(result.ok, true, `seed ${seed} turn ${turn}: chosen move must be legal`);
        assert.equal(result.events.some((ev) => ev.type === 'revert'), false);

        const summary = summarizeValidResolution(result, session, beforeStats, beforeBoard, move);
        assert.equal(summary.cascades >= 1, true);
        assert.ok(session.stats.score > previousScore, 'valid swaps always add score');
        assert.ok(session.stats.score >= previousScore, 'score never decreases');
        assert.equal(session.stats.moves, turn + 1);
        assert.equal(session.stats.matches, previousMatches + summary.totalCleared);
        assert.ok(session.stats.largestCascade >= previousLargest);
        assert.equal(session.stats.best, Math.max(beforeStats.best, session.stats.score));
        assert.equal(storage.getItem(BEST_SCORE_KEY), String(session.stats.best));

        // Invariants after the move.
        assert.equal(hasValidMove(session.board), true, `seed ${seed} turn ${turn}: playable after move`);
        assert.deepEqual(findMatches(session.board), [], `seed ${seed} turn ${turn}: stable after move`);
        assert.ok(isStableBoard(session.board));

        previousScore = session.stats.score;
        previousMatches = session.stats.matches;
        previousLargest = session.stats.largestCascade;
        totalSwaps++;
      }

      assert.equal(session.stats.moves, 20);
      assert.ok(session.stats.score > 0);
      assert.equal(session.stats.best, session.stats.score);
      assert.ok(session.stats.largestCascade >= 1);
      assert.ok(session.stats.matches >= 60, 'at least 3 tiles cleared per move');
    }

    assert.equal(totalSwaps, 60);
  });
});
