// Teste Crush endless session — pure game state + swap/activation resolution.
// No DOM, no dependencies. Everything is deterministic for a given
// { seed, board } so unit tests and e2e (?seed=NNN) can replay exact moves.
//
// STATE
// -----
// createSession({ seed, storage, board? }) -> session:
//   session.seed   seed used for the session RNG
//   session.board  2D array board[row][col], always full between moves (no
//                 nulls). Cells hold either a plain tile value 0..5 OR an
//                 encoded special tile integer (see js/specials.js:
//                 8 + kindIndex*6 + color). Mutated in place by trySwap /
//                 tryActivate / ensurePlayable.
//   session.stats  { score, best, moves, matches, largestCascade }
//                    score          running total points
//                    best           best score known (loaded from storage, never decreases)
//                    moves          number of VALID swaps or direct activations
//                    matches        total number of consumed tiles across all steps
//                    largestCascade highest cascade depth (1..N) reached in one move
//   session.rng    seeded RNG function used for refills/shuffles/reveals/fish (internal)
//   session.storage injected Storage-like { getItem, setItem } (internal)
//
//   `board` is an optional fixture override (advanced/tests): it is validated
//   and cloned, and used verbatim (a dead fixture stays dead until you call
//   ensurePlayable or make a move). Plain values 0..5 and valid encoded special
//   values are accepted. When omitted, a playable 8x8 plain board is generated
//   from `seed`.
//
// SPECIAL CANDIES (section #1, endless-mode adaptation — no levels/orders)
// ------------------------------------------------------------------------
// Encoding + helpers live in js/specials.js. Kinds:
//   stripedRow / stripedCol : clear the whole row / column
//   wrapped                 : 3×3 burst now + delayed 3×3 after gravity/refill
//   fish                    : clear up to 3 random other tiles (session RNG)
//   colorBomb               : colorless; swap with a colored tile clears that
//                             color, swap with a Color Bomb clears the board,
//                             tap/blast clears the most common color
//   coconutWheel            : rolls up to 3 tiles along a direction, turning
//                             them into stripes and detonating them at once
//   coloring                : converts a target color into its own color
//   mystery / lucky         : reveal a random special from their pool when
//                             cleared or tapped (they do NOT activate in the
//                             same step and are never action specials)
//
// Matching is color-aware via tileColor(): colored specials match by their
// color; Color Bomb never matches and acts as a color gap. 2×2 blocks of four
// same-color tiles (findSquares) also clear (→ Fish). A plain swap is legal
// only when it creates a 3+ run OR either tile is a Color Bomb.
//
// Creation from match shapes: matched cells + square cells are grouped into
// orthogonal same-color connected components. Each component creates at most
// ONE special, by priority:
//   1. straight run length >= 6           -> coloring   (colored)
//   2. intersecting h+v runs, union >= 5  -> wrapped    (colored)
//   3. straight run length == 5           -> colorBomb  (colorless)
//   4. straight run length == 4           -> striped (perpendicular: h4 ->
//                                             stripedCol, v4 -> stripedRow)
//   5. 2×2 square                         -> fish       (colored)
//   6. otherwise                          -> none
// Pivot preference: a swapped cell if it belongs to the component and isn't
// Mystery/Lucky; else the L/T intersection cell; else the middle cell of the
// triggering straight run; else the square's top-left cell; else the first
// non-Mystery/Lucky component cell. The pivot's original tile is consumed
// (counted in `cleared`) and replaced by the created special after the step.
//
// Deterministic activation order inside one step:
//   • Seeds (matched cells, square cells, pending wrapped-blast cells, and a
//     directly activated special cell) are added to the cleared set.
//   • Action specials in the cleared set activate in rounds: each round scans
//     the current cleared set row-major and activates every not-yet-activated
//     action special in it; effects add cells to the cleared set (chains are
//     resolved in following rounds). Each special cell activates at most once
//     per step.
//   • Wrapped activations schedule a pending 3×3 blast at the same coordinates;
//     pending blasts fire as the first clears of the NEXT cascade iteration
//     after gravity/refill (multiple pending blasts union their cells).
//   • Coloring conversions and coconut-wheel conversions mutate tiles before
//     the final clear. Coloring's converted tiles are NOT cleared by coloring
//     itself — normal match detection on the following cascade clears them.
//   • Mystery/Lucky tiles in the cleared set are revealed in row-major order
//     (session RNG) at finalization; the revealed special survives at its cell
//     and does NOT activate in the same step. A creation pivot overrides a
//     reveal source at the same cell (only possible when every candidate pivot
//     cell was Mystery/Lucky).
//   • Then all consumed cells are nulled and created/revealed specials placed.
//
// SCORING (one cascade step):
//   gained = (uniqueConsumedCells * 30 + sum over runs of (len-3)*20) * cascade
//   where uniqueConsumedCells is the de-duplicated `cleared` count (matches,
//   squares, blast cells, directly activated special, revealed sources, pivot
//   sources). For plain boards this equals engine.scoreRuns(runs, cascade);
//   a plain 4-run = 140, a 2×2 Fish = 120, special blasts = 30/cell × cascade.
//
// EVENTS
// ------
// trySwap(session, a, b) -> { ok, events }
// -----------------------------------------
// Coordinates are { row, col }. A swap is legal only when engine.canSwap says
// so (adjacent, in bounds, non-null; creates a 3+ color match, OR either tile
// is a Color Bomb).
//
// INVALID swap: nothing changes (board, stats, RNG, storage untouched) and the
// result is { ok: false, events: [ revert ] }:
//   { type: 'revert', a, b, board }
//
// VALID swap: stats.moves increments once. All cascades are resolved and the
// events below are returned in this exact order (N >= 1 cascade steps):
//
//   1. { type: 'swap', a, b, board }
//        The tiles at a and b have been swapped on the board; `board` shows
//        that swapped state (before any clearing).
//
//   2. For cascade = 1..N (one block per cascade step):
//      a. { type: 'match', cascade, runs, squares, cleared, created, revealed,
//           activated, conversions, gained, score, board }
//           runs        engine.findMatches(prevBoard): orientation 'h'|'v',
//                       length, cells (exactly the runs on the board BEFORE
//                       this clear; may be [] for square/blast/reveal-only steps)
//           squares     engine.findSquares(prevBoard) (orientation 'square',
//                       length 4, color, cells); may be []
//           cleared     row-major unique { row, col, value } for every consumed
//                       tile this step, including pivot and revealed sources
//                       and blast cells. `value` is the value held when consumed
//                       (after any wheel/coloring conversion).
//           created     specials created from match shapes this step:
//                       { row, col, value, kind } ([] when none)
//           revealed    Mystery/Lucky reveals: { row, col, value, kind, from }
//                       where `from` is 'mystery'|'lucky' ([] when none)
//           activated   action specials that activated: { row, col, value, kind }
//           conversions coloring conversions: { row, col, from, to }
//           gained      points for this step = (cleared.length*30 + run
//                       bonuses) * cascade
//           score       session.stats.score AFTER adding `gained`
//           board       snapshot AFTER the clear: every `cleared` cell is null
//                       EXCEPT cells in `created`/`revealed`, which hold the new
//                       special code.
//      b. { type: 'fall', cascade, movements, board }
//           movements engine.applyGravity movements (special codes preserved)
//           board   snapshot AFTER gravity + refill (full, no nulls).
//      c. { type: 'spawn', cascade, spawns, board }
//           spawns  new top tiles (plain 0..5): { col, row, value }.
//           board   same post-gravity snapshot as the preceding `fall` event.
//
//   3. { type: 'cascade-end', cascades, gained, score, board }
//        cascades = N, gained = total points earned by the move.
//
//   4. { type: 'reshuffle', reason: 'no-moves', message, shuffles, board }  (optional)
//        Only when the resolved board has no legal move; board already shuffled
//        into a match-/square-free playable arrangement.
//
//   5. { type: 'gift', kind: 'mystery'|'lucky', row, col, value, board }  (optional)
//        Endless-mode cadence for Mystery/Lucky Candy, checked after cascades
//        and optional reshuffle: stats.moves % 12 === 0 -> Lucky Candy; else
//        stats.moves % 5 === 0 -> Mystery Candy. The gift replaces one plain
//        tile (scanning rotated row-major plain cells; no main-RNG consumption)
//        at a cell that keeps findMatches === [] and hasValidMove === true
//        (probed on a clone). Skipped silently when no safe cell exists.
//        `value` is the placed encoded special; `board` is the post-gift board.
//
//   6. { type: 'score', total, best, gained, moves, board }
//        Final event of every valid swap/activation. `total` = stats.score,
//        `best` = stats.best (updated and persisted if improved), `gained` =
//        points earned by this move, `moves` = stats.moves, `board` = final
//        board snapshot (identical to session.board).
//
// tryActivate(session, coord) -> { ok, events }
// ---------------------------------------------
// Direct activation (tapping a special). Valid only when `coord` holds any
// special tile (action special OR Mystery/Lucky). Invalid -> { ok:false,
// events: [] } with NO state change (board, stats, RNG, storage untouched).
// Valid: stats.moves increments once and events are:
//   { type: 'activate', coord, value, kind, board }   (board before the effect)
//   then the same cascade block(s) as trySwap, cascade-end, optional reshuffle,
//   optional gift, score. Cascade 1 always runs (even when the board has no
//   runs/squares) seeded with the activated tile.
//   • Action special: its effect resolves as cascade 1 and chains/cascades
//     continue normally.
//   • Mystery/Lucky: emits activate + one match-ish step with runs: [],
//     squares: [], cleared: [the source tile], created: [], revealed: [...],
//     gained = 30, then fall/spawn with movements: [] and spawns: [] (the
//     revealed special survives at that cell, so the board stays full),
//     cascade-end, optional reshuffle/gift, score.
//
// Every event carries a freshly cloned `board` snapshot; mutating an event's
// board/runs/cleared/etc. can never affect the session. `ensurePlayable` events
// follow the reshuffle shape.
//
// BEST SCORE STORAGE
// ------------------
// Stored in injected Storage-like { getItem(key), setItem(key, value) } under
// BEST_SCORE_KEY as a decimal string. Missing/invalid/throwing storage is
// tolerated: malformed stored values sanitize to 0, and a failed write leaves
// the in-memory best updated without breaking gameplay.

import {
  createBoard,
  findMatches,
  findSquares,
  canSwap,
  swapCells,
  applyGravity,
  hasValidMove,
  shuffleBoard,
  TILE_TYPES,
  BASE_CELL_SCORE,
  RUN_BONUS_PER_EXTRA,
} from './engine.js';
import { mulberry32, randomInt } from './rng.js';
import {
  isSpecial,
  specialKind,
  tileColor,
  encodeSpecial,
  isActionSpecial,
  COLOR_BOMB,
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COCONUT_WHEEL,
  COLORING,
  MYSTERY,
  LUCKY,
  MYSTERY_REVEAL_POOL,
  LUCKY_REVEAL_POOL,
  COLOR_COUNT,
} from './specials.js';

/** Storage key under which the all-time best score is persisted. */
export const BEST_SCORE_KEY = 'teste-crush.best';

/** Friendly message attached to reshuffle events for the UI. */
export const RESHUFFLE_MESSAGE = 'No more moves — shuffling the buddies!';

/** Safety cap on cascade steps in one move (guards against impossible loops). */
const MAX_CASCADES = 100;
/** Safety cap on special activation rounds inside one cascade step. */
const MAX_ACTIVATION_ROUNDS = 500;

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

function coordKey(row, col) {
  return `${row},${col}`;
}

function compareCells(a, b) {
  return a.row - b.row || a.col - b.col;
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
      const plain = v >= 0 && v < TILE_TYPES;
      if (!plain && !isSpecial(v)) {
        throw new RangeError(
          `createSession: board[${r}][${c}] = ${v} is not a plain tile 0..${TILE_TYPES - 1} or a valid special tile`,
        );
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

/** Most common color (0..5) on the board, tie-break lowest index. */
function mostCommonColor(board, excludeColor = null) {
  const rows = board.length;
  const cols = board[0].length;
  const counts = new Array(COLOR_COUNT).fill(0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const color = tileColor(board[r][c]);
      if (color === null || color < 0) continue;
      if (excludeColor !== null && color === excludeColor) continue;
      counts[color] += 1;
    }
  }
  let best = null;
  let bestCount = 0;
  for (let i = 0; i < COLOR_COUNT; i++) {
    if (i === excludeColor) continue;
    if (counts[i] > bestCount) {
      bestCount = counts[i];
      best = i;
    }
  }
  return best;
}

/**
 * Group matched run cells + square cells into orthogonal connected components
 * of the same match color. Components are returned sorted by their row-major
 * first cell; cells inside each component are sorted row-major.
 */
function buildComponents(runs, squares, board) {
  const cellMap = new Map();
  const addCell = (cell) => {
    const key = coordKey(cell.row, cell.col);
    if (!cellMap.has(key)) {
      cellMap.set(key, {
        row: cell.row,
        col: cell.col,
        color: tileColor(board[cell.row][cell.col]),
      });
    }
  };
  for (const run of runs) {
    for (const cell of run.cells) addCell(cell);
  }
  for (const square of squares) {
    for (const cell of square.cells) addCell(cell);
  }
  if (cellMap.size === 0) return [];

  const parent = new Map();
  for (const key of cellMap.keys()) parent.set(key, key);
  const find = (key) => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = key;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur);
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const [key, cell] of cellMap) {
    for (const [dr, dc] of [
      [0, 1],
      [1, 0],
    ]) {
      const nKey = coordKey(cell.row + dr, cell.col + dc);
      const neighbor = cellMap.get(nKey);
      if (neighbor && neighbor.color === cell.color) union(key, nKey);
    }
  }

  const groups = new Map();
  for (const [key, cell] of cellMap) {
    const root = find(key);
    if (!groups.has(root)) {
      groups.set(root, { color: cell.color, cells: [], runs: [], squares: [] });
    }
    groups.get(root).cells.push({ row: cell.row, col: cell.col });
  }
  for (const group of groups.values()) group.cells.sort(compareCells);

  for (const run of runs) {
    const first = run.cells[0];
    const root = find(coordKey(first.row, first.col));
    const group = groups.get(root);
    if (group) group.runs.push(run);
  }
  for (const square of squares) {
    const first = square.cells[0];
    const root = find(coordKey(first.row, first.col));
    const group = groups.get(root);
    if (group) group.squares.push(square);
  }

  const components = Array.from(groups.values());
  components.sort((a, b) => compareCells(a.cells[0], b.cells[0]));
  return components;
}

/**
 * Decide the single special (if any) a matched component creates and pick its
 * deterministic pivot cell. Returns { row, col, value, kind } or null.
 */
function planCreation(component, board, swappedCoords) {
  const runs = component.runs;
  const squares = component.squares;

  // Priority 2: intersecting horizontal + vertical runs with >= 5 unique cells.
  let intersect = null;
  const hRuns = runs.filter((run) => run.orientation === 'h');
  const vRuns = runs.filter((run) => run.orientation === 'v');
  for (const h of hRuns) {
    for (const v of vRuns) {
      let shared = null;
      for (const hc of h.cells) {
        for (const vc of v.cells) {
          if (hc.row === vc.row && hc.col === vc.col) {
            shared = { row: hc.row, col: hc.col };
            break;
          }
        }
        if (shared) break;
      }
      if (!shared) continue;
      const union = new Set();
      for (const c of h.cells) union.add(coordKey(c.row, c.col));
      for (const c of v.cells) union.add(coordKey(c.row, c.col));
      if (union.size >= 5) {
        intersect = { h, v, cell: shared, size: union.size };
        break;
      }
    }
    if (intersect) break;
  }

  // Priority 1..5.
  let kind = null;
  let ruleRun = null;
  let ruleSquare = null;
  const longRun = runs.find((run) => (run.length ?? run.cells.length) >= 6);
  if (longRun) {
    kind = COLORING;
    ruleRun = longRun;
  } else if (intersect) {
    kind = WRAPPED;
  } else {
    const five = runs.find((run) => (run.length ?? run.cells.length) === 5);
    if (five) {
      kind = COLOR_BOMB;
      ruleRun = five;
    } else {
      const four = runs.find((run) => (run.length ?? run.cells.length) === 4);
      if (four) {
        kind = four.orientation === 'h' ? STRIPED_COL : STRIPED_ROW;
        ruleRun = four;
      } else if (squares.length > 0) {
        kind = FISH;
        ruleSquare = squares[0];
      }
    }
  }
  if (!kind) return null;

  const isRevealCell = (row, col) => {
    const k = specialKind(board[row][col]);
    return k === MYSTERY || k === LUCKY;
  };
  const compKeys = new Set(component.cells.map((c) => coordKey(c.row, c.col)));
  let pivot = null;

  // 1. Swapped cell (a or b) if in component and not Mystery/Lucky.
  if (Array.isArray(swappedCoords)) {
    for (const coord of swappedCoords) {
      if (!coord) continue;
      const key = coordKey(coord.row, coord.col);
      if (compKeys.has(key) && !isRevealCell(coord.row, coord.col)) {
        pivot = { row: coord.row, col: coord.col };
        break;
      }
    }
  }
  // 2. L/T intersection cell.
  if (!pivot && intersect && !isRevealCell(intersect.cell.row, intersect.cell.col)) {
    pivot = { row: intersect.cell.row, col: intersect.cell.col };
  }
  // 3. Middle cell of the triggering straight run.
  if (!pivot && ruleRun && Array.isArray(ruleRun.cells) && ruleRun.cells.length > 0) {
    const mid = ruleRun.cells[Math.floor((ruleRun.cells.length - 1) / 2)];
    if (mid && !isRevealCell(mid.row, mid.col)) pivot = { row: mid.row, col: mid.col };
  }
  // 4. Square top-left cell.
  if (!pivot && ruleSquare && ruleSquare.cells.length > 0) {
    const tl = ruleSquare.cells[0];
    if (tl && !isRevealCell(tl.row, tl.col)) pivot = { row: tl.row, col: tl.col };
  }
  // 5. Any non-reveal component cell row-major.
  if (!pivot) {
    const cell = component.cells.find((c) => !isRevealCell(c.row, c.col));
    if (cell) pivot = { row: cell.row, col: cell.col };
  }
  // 6. Fallback: first component cell (only when every cell is Mystery/Lucky).
  if (!pivot) {
    const cell = component.cells[0];
    pivot = { row: cell.row, col: cell.col };
  }

  const value = kind === COLOR_BOMB ? encodeSpecial(COLOR_BOMB) : encodeSpecial(kind, component.color);
  return { row: pivot.row, col: pivot.col, value, kind };
}

/**
 * Resolve one cascade step: seed cleared cells, activate chain reactions,
 * reveal Mystery/Lucky, create match-shape specials, clear consumed cells and
 * score. Returns step details (including pending wrapped blasts for the next
 * cascade iteration). Mutates `board` in place.
 */
function runClearStep(board, rng, options) {
  const {
    runs = [],
    squares = [],
    pendingBlasts = [],
    directCell = null,
    colorBombOverrides = null,
    coloringOverrides = null,
    wheelSwapDirs = null,
    swappedCoords = [],
    cascade = 1,
  } = options;

  const rows = board.length;
  const cols = board[0].length;

  // Creation plans are derived from the pre-clearing match shapes + board.
  const components = buildComponents(runs, squares, board);
  const plans = [];
  for (const component of components) {
    const plan = planCreation(component, board, swappedCoords);
    if (plan) plans.push(plan);
  }

  const cleared = new Map();
  const activated = [];
  const activatedKeys = new Set();
  const conversions = [];
  const nextPendingBlasts = [];
  const pendingBlastKeys = new Set();

  const addCell = (row, col) => {
    if (!Number.isInteger(row) || !Number.isInteger(col)) return false;
    if (row < 0 || row >= rows || col < 0 || col >= cols) return false;
    const value = board[row][col];
    if (value === null || value === undefined) return false;
    const key = coordKey(row, col);
    if (cleared.has(key)) return false;
    cleared.set(key, { row, col, value });
    return true;
  };

  const setCellValue = (row, col, newValue) => {
    board[row][col] = newValue;
    const entry = cleared.get(coordKey(row, col));
    if (entry) entry.value = newValue;
  };

  const addColor = (color) => {
    if (color === null || color === undefined || color < 0) return;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (tileColor(board[r][c]) === color) addCell(r, c);
      }
    }
  };

  // ----- Seed cleared cells -------------------------------------------------
  for (const run of runs) {
    for (const cell of run.cells) addCell(cell.row, cell.col);
  }
  for (const square of squares) {
    for (const cell of square.cells) addCell(cell.row, cell.col);
  }
  for (const blast of pendingBlasts) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) addCell(blast.row + dr, blast.col + dc);
    }
  }
  if (directCell) addCell(directCell.row, directCell.col);
  if (colorBombOverrides) {
    for (const override of colorBombOverrides.values()) {
      addCell(override.row, override.col);
    }
  }

  // ----- Deterministic chain activation rounds ------------------------------
  const applyEffect = (kind, value, row, col, key) => {
    switch (kind) {
      case STRIPED_ROW: {
        for (let c = 0; c < cols; c++) addCell(row, c);
        break;
      }
      case STRIPED_COL: {
        for (let r = 0; r < rows; r++) addCell(r, col);
        break;
      }
      case WRAPPED: {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) addCell(row + dr, col + dc);
        }
        const pbKey = coordKey(row, col);
        if (!pendingBlastKeys.has(pbKey)) {
          pendingBlastKeys.add(pbKey);
          nextPendingBlasts.push({ row, col });
        }
        break;
      }
      case FISH: {
        const candidates = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = board[r][c];
            if (v === null || v === undefined) continue;
            if (cleared.has(coordKey(r, c))) continue;
            candidates.push({ row: r, col: c });
          }
        }
        for (let i = 0; i < 3 && candidates.length > 0; i++) {
          const idx = randomInt(rng, candidates.length);
          const pick = candidates.splice(idx, 1)[0];
          addCell(pick.row, pick.col);
        }
        break;
      }
      case COLOR_BOMB: {
        const override = colorBombOverrides ? colorBombOverrides.get(key) : null;
        if (override && override.mode === 'all') {
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) addCell(r, c);
          }
        } else {
          let targetColor = null;
          if (override && Number.isInteger(override.targetColor) && override.targetColor >= 0) {
            targetColor = override.targetColor;
          } else {
            targetColor = mostCommonColor(board);
          }
          addColor(targetColor);
        }
        break;
      }
      case COCONUT_WHEEL: {
        let dir = wheelSwapDirs ? wheelSwapDirs.get(key) : null;
        if (!dir) {
          const run = runs.find((candidate) =>
            candidate.cells.some((cell) => cell.row === row && cell.col === col),
          );
          if (run) {
            dir = run.orientation === 'h' ? { dr: 0, dc: 1 } : { dr: 1, dc: 0 };
          } else {
            dir = { dr: 0, dc: 1 }; // tapped/blasted default: horizontal right
          }
        }
        const stripeKind = dir.dr === 0 ? STRIPED_COL : STRIPED_ROW;
        let r = row + dir.dr;
        let c = col + dir.dc;
        let converted = 0;
        while (converted < 3 && r >= 0 && r < rows && c >= 0 && c < cols) {
          const tile = board[r][c];
          if (tile !== null && tile !== undefined) {
            const color = tileColor(tile);
            if (color !== null && color >= 0) {
              const newValue = encodeSpecial(stripeKind, color);
              setCellValue(r, c, newValue);
              addCell(r, c);
            } else {
              // Colorless tile on the ray: cannot become a colored stripe, but
              // it is cleared (and chain-activates) as one of the passed tiles.
              addCell(r, c);
            }
            converted += 1;
          }
          r += dir.dr;
          c += dir.dc;
        }
        break;
      }
      case COLORING: {
        const ownColor = tileColor(value);
        const override = coloringOverrides ? coloringOverrides.get(key) : null;
        let targetColor;
        if (override !== null && override !== undefined && override >= 0) {
          targetColor = override;
        } else {
          targetColor = mostCommonColor(board, ownColor);
        }
        if (
          targetColor !== null &&
          targetColor !== undefined &&
          targetColor >= 0 &&
          targetColor !== ownColor
        ) {
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const tile = board[r][c];
              if (tile === null || tile === undefined) continue;
              if (tileColor(tile) !== targetColor) continue;
              let newValue;
              if (isSpecial(tile)) {
                const k = specialKind(tile);
                if (k === COLOR_BOMB) continue;
                newValue = encodeSpecial(k, ownColor);
              } else {
                newValue = ownColor;
              }
              if (newValue !== tile) {
                conversions.push({ row: r, col: c, from: tile, to: newValue });
                setCellValue(r, c, newValue);
              }
            }
          }
        }
        break;
      }
      default:
        break;
    }
  };

  for (let round = 0; round < MAX_ACTIVATION_ROUNDS; round++) {
    const snapshot = Array.from(cleared.values()).sort(compareCells);
    let anyActivated = false;
    for (const entry of snapshot) {
      const key = coordKey(entry.row, entry.col);
      if (activatedKeys.has(key)) continue;
      const value = board[entry.row][entry.col];
      if (!isActionSpecial(value)) continue;
      activatedKeys.add(key);
      entry.value = value;
      const kind = specialKind(value);
      activated.push({ row: entry.row, col: entry.col, value, kind });
      applyEffect(kind, value, entry.row, entry.col, key);
      anyActivated = true;
    }
    if (!anyActivated) break;
  }

  // ----- Finalize reveals + creations ---------------------------------------
  const created = [];
  const revealed = [];
  const pivotKeys = new Set();
  for (const plan of plans) {
    pivotKeys.add(coordKey(plan.row, plan.col));
    created.push({ row: plan.row, col: plan.col, value: plan.value, kind: plan.kind });
  }

  const clearedSorted = Array.from(cleared.values()).sort(compareCells);
  const revealPlacements = [];
  for (const entry of clearedSorted) {
    const key = coordKey(entry.row, entry.col);
    if (pivotKeys.has(key)) continue;
    const current = board[entry.row][entry.col];
    const kind = specialKind(current);
    if (kind !== MYSTERY && kind !== LUCKY) continue;
    entry.value = current;
    const pool = kind === LUCKY ? LUCKY_REVEAL_POOL : MYSTERY_REVEAL_POOL;
    const revealedKind = pool[randomInt(rng, pool.length)];
    const color = tileColor(current);
    const newValue =
      revealedKind === COLOR_BOMB
        ? encodeSpecial(COLOR_BOMB)
        : encodeSpecial(revealedKind, color);
    const reveal = { row: entry.row, col: entry.col, value: newValue, kind: revealedKind, from: kind };
    revealed.push(reveal);
    revealPlacements.push(reveal);
  }

  // Score from the consumed cells + run bonuses, already sorted captured values.
  const clearedList = clearedSorted.map((entry) => ({
    row: entry.row,
    col: entry.col,
    value: entry.value,
  }));
  let bonus = 0;
  for (const run of runs) {
    const len = run.length ?? (Array.isArray(run.cells) ? run.cells.length : 0);
    if (len > 3) bonus += (len - 3) * RUN_BONUS_PER_EXTRA;
  }
  const gained = (clearedList.length * BASE_CELL_SCORE + bonus) * cascade;

  // Clear consumed cells, then place surviving created / revealed specials.
  for (const entry of clearedSorted) {
    board[entry.row][entry.col] = null;
  }
  for (const plan of plans) {
    board[plan.row][plan.col] = plan.value;
  }
  for (const reveal of revealPlacements) {
    board[reveal.row][reveal.col] = reveal.value;
  }

  return {
    cleared: clearedList,
    created,
    revealed,
    activated,
    conversions,
    nextPendingBlasts,
    gained,
  };
}

/**
 * Resolve the cascade loop for a valid move/activation, append all events and
 * finish with cascade-end / reshuffle / gift / score. Mutates session in place.
 */
function resolveBoard(session, events, options = {}) {
  const board = session.board;
  const stats = session.stats;
  const {
    forceFirstStep = false,
    directCell = null,
    colorBombOverrides = null,
    coloringOverrides = null,
    wheelSwapDirs = null,
    swappedCoords = [],
  } = options;

  let cascade = 0;
  let totalGained = 0;
  let pendingBlasts = [];
  let first = true;

  while (cascade < MAX_CASCADES) {
    const runs = findMatches(board);
    const squares = findSquares(board);
    const force = first && forceFirstStep;
    if (!force && runs.length === 0 && squares.length === 0 && pendingBlasts.length === 0) break;

    cascade += 1;
    const step = runClearStep(board, session.rng, {
      runs,
      squares,
      pendingBlasts,
      directCell: first ? directCell : null,
      colorBombOverrides: first ? colorBombOverrides : null,
      coloringOverrides: first ? coloringOverrides : null,
      wheelSwapDirs: first ? wheelSwapDirs : null,
      swappedCoords: first ? swappedCoords : [],
      cascade,
    });
    pendingBlasts = step.nextPendingBlasts;
    first = false;

    stats.score += step.gained;
    stats.matches += step.cleared.length;
    stats.largestCascade = Math.max(stats.largestCascade, cascade);
    totalGained += step.gained;

    events.push({
      type: 'match',
      cascade,
      runs,
      squares,
      cleared: step.cleared,
      created: step.created,
      revealed: step.revealed,
      activated: step.activated,
      conversions: step.conversions,
      gained: step.gained,
      score: stats.score,
      board: cloneBoard(board),
    });

    const { movements, spawns } = applyGravity(board, session.rng);
    events.push({ type: 'fall', cascade, movements, board: cloneBoard(board) });
    events.push({ type: 'spawn', cascade, spawns, board: cloneBoard(board) });
  }

  events.push({
    type: 'cascade-end',
    cascades: cascade,
    gained: totalGained,
    score: stats.score,
    board: cloneBoard(board),
  });

  // Never leave the player stuck: reshuffle if the board has no moves.
  events.push(...ensurePlayable(session));

  // Best score: update in memory and persist if improved.
  if (stats.score > stats.best) {
    stats.best = stats.score;
    saveBest(session.storage, stats.best);
  }

  // Endless-mode Mystery/Lucky gift cadence, immediately before the score event.
  const gift = maybeGift(session);
  if (gift) events.push(gift);

  events.push({
    type: 'score',
    total: stats.score,
    best: stats.best,
    gained: totalGained,
    moves: stats.moves,
    board: cloneBoard(board),
  });
}

/**
 * Place a Mystery (moves % 5) or Lucky (moves % 12) Candy on a safe plain cell.
 * Uses a deterministic rotated scan over plain tiles and probes a clone; does
 * NOT consume the main session RNG. Returns a gift event or null.
 */
function maybeGift(session) {
  const moves = session.stats.moves;
  let kind = null;
  if (moves > 0 && moves % 12 === 0) kind = LUCKY;
  else if (moves > 0 && moves % 5 === 0) kind = MYSTERY;
  if (!kind) return null;

  const board = session.board;
  const rows = board.length;
  const cols = board[0].length;
  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = board[r][c];
      if (Number.isInteger(v) && v >= 0 && v < TILE_TYPES) {
        positions.push({ row: r, col: c, color: v });
      }
    }
  }
  if (positions.length === 0) return null;

  const start = (moves * 7) % positions.length;
  for (let k = 0; k < positions.length; k++) {
    const pos = positions[(start + k) % positions.length];
    const value = encodeSpecial(kind, pos.color);
    const candidate = cloneBoard(board);
    candidate[pos.row][pos.col] = value;
    if (
      findMatches(candidate).length === 0 &&
      findSquares(candidate).length === 0 &&
      hasValidMove(candidate)
    ) {
      board[pos.row][pos.col] = value;
      return {
        type: 'gift',
        kind: kind === LUCKY ? 'lucky' : 'mystery',
        row: pos.row,
        col: pos.col,
        value,
        board: cloneBoard(board),
      };
    }
  }
  return null;
}

/** Build cascade-1 context (overrides / wheel directions / pivot coords) for a swap. */
function buildSwapContext(board, a, b, va, vb) {
  const swappedCoords = [copyCoord(a), copyCoord(b)];
  const colorBombOverrides = new Map();
  const coloringOverrides = new Map();
  const wheelSwapDirs = new Map();

  const keyA = coordKey(a.row, a.col);
  const keyB = coordKey(b.row, b.col);
  const bombA = specialKind(va) === COLOR_BOMB; // bomb moved to b
  const bombB = specialKind(vb) === COLOR_BOMB; // bomb moved to a
  let forceFirstStep = false;

  if (bombA || bombB) {
    forceFirstStep = true;
    if (bombA && bombB) {
      colorBombOverrides.set(keyA, { row: a.row, col: a.col, mode: 'all' });
      colorBombOverrides.set(keyB, { row: b.row, col: b.col, mode: 'all' });
    } else if (bombA) {
      // bomb now at b; colored partner now at a
      const targetColor = tileColor(board[a.row][a.col]);
      colorBombOverrides.set(keyB, { row: b.row, col: b.col, targetColor });
    } else {
      // bomb now at a; colored partner now at b
      const targetColor = tileColor(board[b.row][b.col]);
      colorBombOverrides.set(keyA, { row: a.row, col: a.col, targetColor });
    }
  }

  // Coloring swapped with a colored tile: target = that partner's color.
  if (specialKind(vb) === COLORING) {
    const partnerColor = tileColor(board[b.row][b.col]);
    if (partnerColor !== null && partnerColor >= 0) {
      coloringOverrides.set(keyA, partnerColor);
    }
  }
  if (specialKind(va) === COLORING) {
    const partnerColor = tileColor(board[a.row][a.col]);
    if (partnerColor !== null && partnerColor >= 0) {
      coloringOverrides.set(keyB, partnerColor);
    }
  }

  // Coconut wheel swap direction: continue travel away from where it came.
  const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);
  if (specialKind(vb) === COCONUT_WHEEL) {
    wheelSwapDirs.set(keyA, { dr: sign(a.row - b.row), dc: sign(a.col - b.col) });
  }
  if (specialKind(va) === COCONUT_WHEEL) {
    wheelSwapDirs.set(keyB, { dr: sign(b.row - a.row), dc: sign(b.col - a.col) });
  }

  return { forceFirstStep, colorBombOverrides, coloringOverrides, wheelSwapDirs, swappedCoords };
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
 *   (validated and cloned; plain 0..5 and valid special codes accepted).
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
 * matches/squares and at least one legal move, and a single `reshuffle` event
 * is returned:
 *   { type: 'reshuffle', reason: 'no-moves', message, shuffles: 1, board }
 * Stats (score, best, moves, matches, largestCascade) and storage are untouched.
 * Pending matches are the responsibility of the resolver; this only checks for
 * a legal move.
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
    (!hasValidMove(session.board) ||
      findMatches(session.board).length > 0 ||
      findSquares(session.board).length > 0)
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
 * squares, special activations, gravity, refills, cascades, reshuffle (when
 * dead), gift cadence and scoring.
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
  const coordA = copyCoord(a);
  const coordB = copyCoord(b);
  const va = board[a.row][a.col];
  const vb = board[b.row][b.col];
  swapCells(board, a, b);
  stats.moves += 1;
  events.push({ type: 'swap', a: coordA, b: coordB, board: cloneBoard(board) });

  const context = buildSwapContext(board, a, b, va, vb);
  resolveBoard(session, events, context);

  return { ok: true, events };
}

/**
 * Directly activate a special tile at `coord` (tap/click/keyboard). Valid for
 * any special tile (action special or Mystery/Lucky). Invalid when the cell is
 * empty, out of bounds or a plain tile: returns { ok:false, events: [] } with
 * no state change.
 *
 * @param {object} session session from createSession (mutated in place)
 * @param {{row: number, col: number}} coord
 * @returns {{ok: boolean, events: object[]}}
 */
export function tryActivate(session, coord) {
  if (!session || !Array.isArray(session.board) || !session.stats) {
    throw new TypeError('tryActivate: a session from createSession is required');
  }
  const board = session.board;
  const stats = session.stats;
  if (
    !coord ||
    !Number.isInteger(coord.row) ||
    !Number.isInteger(coord.col) ||
    coord.row < 0 ||
    coord.row >= board.length ||
    coord.col < 0 ||
    coord.col >= board[0].length
  ) {
    return { ok: false, events: [] };
  }
  const value = board[coord.row][coord.col];
  if (value === null || value === undefined || !isSpecial(value)) {
    return { ok: false, events: [] };
  }

  const events = [];
  const kind = specialKind(value);
  stats.moves += 1;
  events.push({
    type: 'activate',
    coord: copyCoord(coord),
    value,
    kind,
    board: cloneBoard(board),
  });

  resolveBoard(session, events, {
    forceFirstStep: true,
    directCell: copyCoord(coord),
    swappedCoords: [],
  });

  return { ok: true, events };
}
