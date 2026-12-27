// Teste Crush endless session — pure game state + swap resolution, no DOM.
//
// A session wraps the engine board with score/stats, a seeded RNG, and an
// optional Storage-like object for best-score persistence. Everything is
// deterministic for a given { seed, board } so unit tests and e2e (?seed=NNN)
// can replay exact moves.
//
// STATE
// -----
// createSession({ seed, storage, board? }) -> session:
//   session.seed   seed used for the session RNG
//   session.board  2D array board[row][col], values 0..5; always full between
//                 swaps (no nulls). Mutated in place by trySwap / ensurePlayable.
//   session.stats  { score, best, moves, matches, largestCascade }
//                    score          running total points
//                    best           best score known (loaded from storage, never decreases)
//                    moves          number of VALID swaps made
//                    matches        total number of tiles cleared across all cascades
//                    largestCascade highest cascade depth (1..N) reached in one swap
//   session.rng    seeded RNG function used for refills/shuffles (internal)
//   session.storage injected Storage-like { getItem, setItem } (internal)
//
//   `board` is an optional fixture override (advanced/tests): it is validated
//   and cloned, and used verbatim (a dead fixture stays dead until you call
//   ensurePlayable or make a move). When omitted, a playable 8x8 board is
//   generated from `seed`.
//
// trySwap(session, a, b) -> { ok, events }
// -----------------------------------------
// Coordinates are { row, col }. A swap is legal only when engine.canSwap says
// so (adjacent, in bounds, different tiles, and it creates a match).
//
// INVALID swap: nothing changes (board, stats, RNG, storage untouched) and the
// result is { ok: false, events: [ revert ] }:
//   { type: 'revert', a, b, board }
//   `a`, `b` are the requested coordinates; `board` is the unchanged snapshot.
//
// VALID swap: stats.moves increments once. All cascades are resolved and the
// events below are returned in this exact order (N >= 1 cascades):
//
//   1. { type: 'swap', a, b, board }
//        The tiles at a and b have been swapped on the board; `board` shows
//        that swapped state (before any clearing). Good moment for the swap
//        animation.
//
//   2. For cascade = 1..N (the cascade block repeats once per chain step):
//      a. { type: 'match', cascade, runs, cleared, gained, score, board }
//           runs    engine runs (orientation 'h'|'v', length, cells) exactly
//                   as found on the board BEFORE this clear.
//           cleared row-major de-duplicated array of { row, col, value } —
//                   the tiles removed by this step and the value each held
//                   (so the UI can play the high-five/pop before removing).
//           gained  points for this step = scoreRuns(runs, cascade).
//           score   session.stats.score AFTER adding `gained`.
//           board   snapshot AFTER clearing: cleared cells are null, all other
//                   cells unchanged. Play the high-five on `cleared` using the
//                   previous event's board, then apply this cleared board.
//      b. { type: 'fall', cascade, movements, board }
//           movements engine.applyGravity movements: { col, value, fromRow, toRow }
//                   for existing tiles that fell (toRow > fromRow).
//           board   snapshot AFTER gravity + refill (full, no nulls).
//      c. { type: 'spawn', cascade, spawns, board }
//           spawns  new top tiles: { col, row, value }.
//           board   same post-gravity snapshot as the preceding `fall` event.
//           (applyGravity collapses and refills atomically, so `fall` and
//           `spawn` share one board state: animate existing tiles falling using
//           `movements`, then reveal the new tiles listed in `spawns`.)
//
//   3. { type: 'cascade-end', cascades, gained, score, board }
//        cascades = N (number of cascade steps in this swap); gained = total
//        points earned by the swap; score = stats.score; board = final board
//        after all clears/refills.
//
//   4. { type: 'reshuffle', reason: 'no-moves', message, shuffles, board }  (optional)
//        Only when the resolved board has no legal move. The board has already
//        been reshuffled in place into a match-free, playable arrangement;
//        `message` is a friendly UI string; `shuffles` is 1 for one reshuffle
//        operation; `board` is the new playable snapshot. Score is preserved.
//
//   5. { type: 'score', total, best, gained, moves, board }
//        Final event of every valid swap. `total` = stats.score, `best` =
//        stats.best (updated and persisted if `total` beat it), `gained` =
//        points earned by this swap, `moves` = stats.moves, `board` = final
//        board snapshot (identical to session.board).
//
// Every event carries a freshly cloned `board` snapshot; mutating an event's
// board/runs/etc. can never affect the session. `ensurePlayable` events follow
// the same reshuffle shape.
//
// BEST SCORE STORAGE
// ------------------
// Stored in injected Storage-like { getItem(key), setItem(key, value) } under
// BEST_SCORE_KEY as a decimal string. Missing/invalid/throwing storage is
// tolerated: malformed stored values sanitize to 0, and a failed write leaves
// the in-memory best updated without breaking gameplay. A new best is written
// as soon as it is reached; lower scores never overwrite it.

import {
  createBoard,
  findMatches,
  matchedCells,
  canSwap,
  swapCells,
  clearCells,
  applyGravity,
  hasValidMove,
  shuffleBoard,
  scoreRuns,
  TILE_TYPES,
} from './engine.js';
import { mulberry32 } from './rng.js';

/** Storage key under which the all-time best score is persisted. */
export const BEST_SCORE_KEY = 'teste-crush.best';

/** Friendly message attached to reshuffle events for the UI. */
export const RESHUFFLE_MESSAGE = 'No more moves — shuffling the buddies!';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function copyCoord(coord) {
  if (!coord || typeof coord !== 'object') return coord;
  return { row: coord.row, col: coord.col };
}

/** Validate a custom fixture board and return a deep copy. */
function validateAndCloneBoard(board) {
  if (!Array.isArray(board) || board.length === 0) {
    throw new TypeError('createSession: board must be a non-empty 2D array');
  }
  const cols = Array.isArray(board[0]) ? board[0].length : 0;
  if (cols === 0) {
    throw new TypeError('createSession: board rows must be non-empty arrays');
  }
  const out = [];
  for (let r = 0; r < board.length; r++) {
    const row = board[r];
    if (!Array.isArray(row) || row.length !== cols) {
      throw new TypeError('createSession: board must be rectangular');
    }
    const copy = new Array(cols);
    for (let c = 0; c < cols; c++) {
      const v = row[c];
      if (typeof v !== 'number' || !Number.isInteger(v)) {
        throw new TypeError(`createSession: board[${r}][${c}] must be an integer tile value`);
      }
      if (v < 0 || v >= TILE_TYPES) {
        throw new RangeError(`createSession: board[${r}][${c}] = ${v} is outside 0..${TILE_TYPES - 1}`);
      }
      copy[c] = v;
    }
    out.push(copy);
  }
  return out;
}

/** Parse a stored best-score value into a non-negative safe integer, or 0. */
function parseBest(raw) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return 0;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }
  return 0;
}

/**
 * Read the persisted best score from a Storage-like object.
 * Never throws: missing methods, null, malformed values and storage exceptions
 * all yield 0.
 * @param {{getItem?: (key: string) => (string|null)}|null|undefined} storage
 * @returns {number}
 */
export function loadBest(storage) {
  if (!storage || typeof storage.getItem !== 'function') return 0;
  try {
    return parseBest(storage.getItem(BEST_SCORE_KEY));
  } catch {
    return 0;
  }
}

/**
 * Persist a best score to a Storage-like object.
 * Never throws: returns true when written, false when storage is missing,
 * malformed or throws.
 * @param {{setItem?: (key: string, value: string) => void}|null|undefined} storage
 * @param {number} value
 * @returns {boolean}
 */
export function saveBest(storage, value) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(BEST_SCORE_KEY, String(parseBest(value)));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Create a new endless session.
 *
 * @param {{
 *   seed?: number|string,
 *   storage?: {getItem?: Function, setItem?: Function}|null,
 *   board?: number[][]
 * }} [options] `seed` defaults to a random 32-bit integer; `storage` is an
 *   optional Storage-like object; `board` is an optional full fixture board
 *   (validated and cloned; dimensions/values preserved).
 * @returns {{
 *   seed: number|string,
 *   board: number[][],
 *   rng: () => number,
 *   storage: object|null,
 *   stats: {score: number, best: number, moves: number, matches: number, largestCascade: number}
 * }}
 */
export function createSession(options = {}) {
  const opts = options !== null && typeof options === 'object' ? options : {};
  const seed = opts.seed ?? Math.floor(Math.random() * 0x100000000) >>> 0;
  const rng = mulberry32(seed);
  const storage = opts.storage ?? null;
  const board = opts.board !== undefined ? validateAndCloneBoard(opts.board) : createBoard(rng);
  const best = loadBest(storage);

  return {
    seed,
    board,
    rng,
    storage,
    stats: {
      score: 0,
      best,
      moves: 0,
      matches: 0,
      largestCascade: 0,
    },
  };
}

/**
 * Guarantee the session board has at least one legal move. If it is already
 * playable (the normal case) nothing happens and `[]` is returned. If it is
 * dead, the board is reshuffled in place with the session RNG until it has no
 * matches and at least one legal move, and a single `reshuffle` event is
 * returned:
 *   { type: 'reshuffle', reason: 'no-moves', message, shuffles: 1, board }
 * Stats (score, best, moves, matches, largestCascade) and storage are untouched.
 * Pending matches are the responsibility of trySwap; this only checks for a
 * legal move.
 *
 * @param {object} session
 * @returns {object[]} reshuffle event(s), or [] when nothing was needed
 */
export function ensurePlayable(session) {
  if (!session || !Array.isArray(session.board) || !session.stats) {
    throw new TypeError('ensurePlayable: a session from createSession is required');
  }
  if (hasValidMove(session.board)) return [];

  let shuffles = 0;
  do {
    shuffleBoard(session.board, session.rng);
    shuffles++;
  } while (
    shuffles < 10 &&
    (!hasValidMove(session.board) || findMatches(session.board).length > 0)
  );

  return [
    {
      type: 'reshuffle',
      reason: 'no-moves',
      message: RESHUFFLE_MESSAGE,
      shuffles: 1,
      board: cloneBoard(session.board),
    },
  ];
}

/**
 * Attempt to swap two adjacent cells and, if legal, resolve all matches,
 * gravity, refills, cascades, reshuffle (when dead) and scoring.
 *
 * See the file header for the complete event contract and semantics.
 * Invalid swaps leave the session completely untouched and emit one revert.
 *
 * @param {object} session session from createSession (mutated in place)
 * @param {{row: number, col: number}} a
 * @param {{row: number, col: number}} b
 * @returns {{ok: boolean, events: object[]}}
 */
export function trySwap(session, a, b) {
  if (!session || !Array.isArray(session.board) || !session.stats) {
    throw new TypeError('trySwap: a session from createSession is required');
  }
  const board = session.board;
  const stats = session.stats;

  // ----- Invalid swap: single revert event, no state, RNG or storage changes.
  if (!canSwap(board, a, b)) {
    return {
      ok: false,
      events: [
        {
          type: 'revert',
          a: copyCoord(a),
          b: copyCoord(b),
          board: cloneBoard(board),
        },
      ],
    };
  }

  const events = [];

  // ----- Swap step.
  const coordA = copyCoord(a);
  const coordB = copyCoord(b);
  swapCells(board, a, b);
  stats.moves += 1;
  events.push({ type: 'swap', a: coordA, b: coordB, board: cloneBoard(board) });

  // ----- Resolve cascades until the board is match-free.
  let cascade = 0;
  let totalGained = 0;
  let runs = findMatches(board);

  while (runs.length > 0) {
    cascade += 1;

    // Capture cleared tiles (with their values) BEFORE clearing.
    const cleared = matchedCells(board).map(({ row, col }) => ({ row, col, value: board[row][col] }));
    const gained = scoreRuns(runs, cascade);

    clearCells(board, cleared);
    stats.score += gained;
    stats.matches += cleared.length;
    stats.largestCascade = Math.max(stats.largestCascade, cascade);
    totalGained += gained;

    events.push({
      type: 'match',
      cascade,
      runs,
      cleared,
      gained,
      score: stats.score,
      board: cloneBoard(board),
    });

    const { movements, spawns } = applyGravity(board, session.rng);
    events.push({ type: 'fall', cascade, movements, board: cloneBoard(board) });
    events.push({ type: 'spawn', cascade, spawns, board: cloneBoard(board) });

    runs = findMatches(board);
  }

  events.push({
    type: 'cascade-end',
    cascades: cascade,
    gained: totalGained,
    score: stats.score,
    board: cloneBoard(board),
  });

  // ----- Never leave the player stuck: reshuffle if the board has no moves.
  events.push(...ensurePlayable(session));

  // ----- Best score: update in memory and persist if improved.
  if (stats.score > stats.best) {
    stats.best = stats.score;
    saveBest(session.storage, stats.best);
  }

  events.push({
    type: 'score',
    total: stats.score,
    best: stats.best,
    gained: totalGained,
    moves: stats.moves,
    board: cloneBoard(board),
  });

  return { ok: true, events };
}
