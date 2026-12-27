// Teste Crush — game boot, screens, input and animation orchestration.
//
// Thin DOM composer around the pure engine/session modules and the ui.js
// presentation primitives. No game rules live here: every swap is resolved by
// session.trySwap(session, a, b) and every direct special activation by
// session.tryActivate(session, coord); their ordered events are fed, one at a
// time, into BoardView animations + HUD/feedback helpers.
//
// INPUT / SPECIALS
// ----------------
// • Plain tile: tap-select then tap-adjacent swap (or swipe/drag) -> attemptSwap.
// • Any special tile (action special, Mystery or Lucky Candy): a tap / click /
//   keyboard activation immediately calls attemptActivate(coord, source) and
//   does NOT select the tile. Swiping/dragging still goes through attemptSwap,
//   so Color Bomb swaps and match-producing special swaps work as swaps.
// • lastMove.source is 'tap'|'swipe'|'keyboard' for swaps, 'combo4'|'key' for
//   the 4-combo helper, and the triggering input ('tap'|'keyboard') for direct
//   activations; activation lastMove entries have a = coord and b = null.
// • resolveMove handles session events: activate, swap, match (extended with
//   squares/created/revealed/activated/conversions), fall, spawn, cascade-end,
//   reshuffle, gift (friendly toast + announcer) and score.
//
// URL parameters (boot)
// ---------------------
//   ?seed=NNN      deterministic 32-bit seed (numbers or strings, hashed via
//                  normalizeSeed). Restarts reuse this seed, so a fresh game is
//                  the exact same initial board. Without ?seed each new session
//                  gets a fresh random uint32 seed.
//   ?motion=off    handled by ui.applyMotionPreference(): <html data-motion="off">,
//                  every animation helper + orchestration step resolves instantly.
//                  prefers-reduced-motion is honored the same way.
//   ?debug=1       installs the read-only window.__teste snapshot hook below.
//                  Without debug=1 nothing is exposed.
//   ?combo4=1      reveals the on-screen "Test 4-combo" button (test helper).
//                  In-game keys 4 / P trigger the same helper without the param.
//
// Debug fixtures (ONLY honored with ?debug=1; ignored in normal play)
// ------------------------------------------------------------------
//   ?debug=1&fixture=dead
//       Starts every fresh session from a match-free, no-legal-move 8x8 board.
//       Boot calls session.ensurePlayable(session), which reshuffles it in place
//       and emits the normal reshuffle event: toast + wiggle, then playable.
//   ?debug=1&board=00112233,...
//       Starts every fresh session from an explicit 8x8 fixture: eight
//       comma-separated (or / ; whitespace separated) rows of eight digits 0..5.
//       The fixture must be match-free; invalid fixtures are ignored silently
//       (normal seeded board is used). A dead fixture is auto-reshuffled by the
//       same ensurePlayable path; a playable match-free fixture is used verbatim.
//   fixture=dead wins if both are supplied. Fixtures never bypass rules beyond
//   choosing the starting board and only exist when debug=1.
//
// Read-only debug contract (window.__teste, only when ?debug=1)
// -------------------------------------------------------------
//   window.__teste.getState()  (alias snapshot()) -> fresh deep-cloned object:
//   {
//     screen: 'title'|'game',
//     seed: number|null,          // seed of the active session (null on title)
//     configuredSeed: number|null,// fixed ?seed value, or null when random
//     fixture: 'dead'|'board'|null,// active debug fixture kind (null otherwise)
//     board: number[][]|null,     // deep clone of session.board
//     stats: {score,best,moves,matches,largestCascade}|null, // clone
//     legalMoves: [{a:{row,col}, b:{row,col}}], // engine.validMoves clone
//     cascade: number,            // cascade value currently shown in the HUD
//     busy: boolean,              // true while a swap/reshuffle is resolving
//     paused: boolean,            // effective pause (pause/how dialog or pause)
//     dialogOpen: boolean,        // any blocking dialog currently open
//     generation: number,         // increments on every fresh session
//     moveId: number,             // increments on every attempted swap (page life)
//     eventSeq: number,           // increments per processed session event step
//     lastEvent: string|null,     // last processed session event type
//     lastMove: null | {          // details of the most recent attempted swap
//       id, ok, source, a, b, eventTypes, cascades, gained, score, moves, finished
//     },
//     assetsReady: boolean        // title art + six sprites preloaded/decoded
//   }
//   Convenience getters return the same values freshly cloned:
//     __teste.board, __teste.stats, __teste.screen, __teste.seed, __teste.busy,
//     __teste.paused, __teste.legalMoves, __teste.cascade, __teste.moveId,
//     __teste.eventSeq, __teste.lastEvent, __teste.lastMove, __teste.generation,
//     __teste.fixture, __teste.configuredSeed, __teste.assetsReady,
//     __teste.dialogOpen
//   The object is frozen; there are no setters, session references or mutators.
//   Mutating anything returned by getState()/getters cannot affect the game.
//
// Pause / restart rules
// ---------------------
//   • Pause opens #pause-dialog and freezes input immediately. Any in-flight
//     animation beat finishes; the next event waits at a gate until the dialog
//     closes (resume / Escape / backdrop / keep playing), then continues safely.
//   • Restart (game button or pause dialog) starts fresh immediately with the
//     fixed ?seed if given. It bumps `generation`, which invalidates every
//     pending continuation of the old move so stale events can never touch the
//     new game's board or HUD.

import {
  createSession,
  trySwap,
  tryActivate,
  ensurePlayable,
} from './session.js';
import { getTitleVoiceState, initTitleVoice } from './audio.js';
import { TILES } from './tiles.js';
import { isSpecial, specialName } from './specials.js';
import { areAdjacent, findMatches, swapCells, validMoves } from './engine.js';
import { normalizeSeed } from './rng.js';
import {
  ANIMATION_MS,
  BoardView,
  announce,
  applyMotionPreference,
  closeDialog,
  currentScreen,
  hideCombo,
  hidePug,
  hideToast,
  initUI,
  isDialogOpen,
  isMotionOff,
  isPugVisible,
  openDialog,
  preloadMatchEffects,
  pulseHudValue,
  setHud,
  showCombo,
  showPug,
  showScreen,
  showToast,
} from './ui.js';

// ---------------------------------------------------------------------------
// Static data + tiny helpers
// ---------------------------------------------------------------------------

const ROWS = 8;
const COLS = 8;

/** Match-free, no-legal-move 8x8 board used by the debug-only fixture=dead. */
const DEAD_FIXTURE = Object.freeze(
  [
    '01201201',
    '12012012',
    '20120120',
    '01201201',
    '12012012',
    '20120120',
    '01201201',
    '12012012',
  ].map((row) => Array.from(row, (ch) => Number(ch))),
);

/** Title art, buddy sprites and current-orientation backdrop art preloaded before play. */
const IS_LANDSCAPE = window.matchMedia?.('(orientation: landscape)').matches ?? false;
const IS_HERO_LANDSCAPE =
  window.matchMedia?.('(orientation: landscape) and (min-width: 700px)').matches ?? false;
const ASSET_PATHS = Object.freeze([
  ...(IS_LANDSCAPE ? ['art/title-art.jpg'] : ['art/logo.webp']),
  ...TILES.map((tile) => tile.sprite),
  ...(IS_LANDSCAPE ? ['art/bg-landscape.jpg'] : ['art/bg-portrait.jpg', 'art/title-bg-portrait.jpg']),
  ...(IS_HERO_LANDSCAPE ? ['art/side-panel.jpg'] : []),
]);

function cloneBoard(board) {
  return Array.isArray(board) ? board.map((row) => row.slice()) : null;
}

function copyCoord(coord) {
  return coord ? { row: coord.row, col: coord.col } : null;
}

function cloneLastMove(move) {
  if (!move) return null;
  return {
    id: move.id,
    ok: move.ok,
    source: move.source,
    a: copyCoord(move.a),
    b: copyCoord(move.b),
    eventTypes: Array.isArray(move.eventTypes) ? move.eventTypes.slice() : [],
    cascades: move.cascades,
    gained: move.gained,
    score: move.score,
    moves: move.moves,
    finished: move.finished,
  };
}

/** Access localStorage without throwing in privacy/restricted contexts. */
function makeSafeStorage() {
  try {
    const ls = window.localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      return ls;
    }
  } catch {
    /* fall through to inert storage */
  }
  return {
    getItem() {
      return null;
    },
    setItem() {},
  };
}

function randomSeed() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] >>> 0;
    }
  } catch {
    /* fall through */
  }
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}

function parseBoardParam(raw) {
  if (typeof raw !== 'string') return null;
  const rows = raw.trim().split(/[,;/\s]+/).filter(Boolean);
  if (rows.length !== ROWS) return null;
  const board = [];
  for (const row of rows) {
    if (!/^[0-5]{8}$/.test(row)) return null;
    board.push(Array.from(row, (ch) => Number(ch)));
  }
  // Keep the session invariant: a fixture must start match-free. Dead boards
  // are still accepted here and auto-reshuffled by ensurePlayable on start.
  if (findMatches(board).length > 0) return null;
  return board;
}

function parseFixtureParam(params) {
  if (params.get('fixture') === 'dead') {
    return { kind: 'dead', board: DEAD_FIXTURE };
  }
  const board = parseBoardParam(params.get('board'));
  if (board) return { kind: 'board', board };
  return null;
}

/** Preload + decode one local image, resolving boolean success (never rejects). */
function preloadImage(src) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
    };
    let img;
    try {
      img = new Image();
    } catch {
      finish(false);
      return;
    }
    const decodeThen = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => finish(true),
          () => finish(true),
        );
      } else {
        finish(true);
      }
    };
    img.decoding = 'async';
    img.onload = decodeThen;
    img.onerror = () => finish(false);
    img.src = src;
    if (img.complete && img.naturalWidth > 0) decodeThen();
  });
}

// ---------------------------------------------------------------------------
// Boot: params, UI chrome, board view, state
// ---------------------------------------------------------------------------

const params = new URLSearchParams(window.location.search);

// Input modality drives the visible keyboard focus ring: pointer/touch play
// stays clean while Tab/arrow/Enter keyboard play gets a clear focus outline.
document.documentElement.dataset.input = 'pointer';
window.addEventListener(
  'keydown',
  () => {
    document.documentElement.dataset.input = 'keyboard';
  },
  true,
);
window.addEventListener(
  'pointerdown',
  () => {
    document.documentElement.dataset.input = 'pointer';
  },
  true,
);

const DEBUG = params.get('debug') === '1';
const COMBO4_MODE = params.get('combo4') === '1';
const seedParam = params.get('seed');
const fixedSeed =
  seedParam !== null && seedParam.trim() !== '' ? normalizeSeed(seedParam) : null;
const fixtureRequest = DEBUG ? parseFixtureParam(params) : null;

const storage = makeSafeStorage();

// Chrome (motion preference, legends, brand strips, declarative dialogs).
applyMotionPreference();
initUI();
initTitleVoice();
showScreen('title', { focus: false });

const boardView = new BoardView('board', { rows: ROWS, cols: COLS });

const playButton = document.getElementById('play-button');
const restartButton = document.getElementById('restart-button');
const pauseButton = document.getElementById('pause-button');
const resumeButton = document.getElementById('resume-button');
const pauseRestartButton = document.getElementById('pause-restart-button');
const pauseDialog = document.getElementById('pause-dialog');
const howDialog = document.getElementById('how-dialog');
const combo4Button = document.getElementById('combo4-button');

if (COMBO4_MODE && combo4Button) combo4Button.hidden = false;

// ----- mutable orchestration state -----------------------------------------
/** @type {ReturnType<typeof createSession>|null} */
let session = null;
let generation = 0; // bumped on every fresh session; invalidates stale continuations
let busy = false; // a swap or initial reshuffle is resolving
let paused = false; // explicit pause (Pause button / pause dialog)
let clickGuard = false; // suppress pointer-synthesized click after our pointer tap
let activePointer = null; // current gesture state
let assetsReady = false;
let currentCascade = 1;

// Monotonic debug/test counters (never reset, safe to observe across restarts).
let moveId = 0;
let eventSeq = 0;
let lastEvent = null;
let lastMove = null;

// Pause gate: continuations await here while frozen, and wake on resume/restart.
let gateWaiters = [];

function isDialogBlocking() {
  return isDialogOpen(pauseDialog) || isDialogOpen(howDialog);
}

/** Motion/input is frozen while paused or while a blocking dialog is open. */
function isFrozen() {
  return paused || isDialogBlocking();
}

/** True when player input (taps, drags, keys, swaps) should be honored. */
function canInteract() {
  return (
    currentScreen() === 'game' &&
    session !== null &&
    !busy &&
    !isFrozen()
  );
}

function releaseGate() {
  if (gateWaiters.length === 0) return;
  const waiters = gateWaiters;
  gateWaiters = [];
  for (const wake of waiters) {
    try {
      wake();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Resolve true when the generation is still current and nothing is frozen.
 * While frozen, waits until resume/close/restart, then re-checks.
 */
async function checkpoint(gen) {
  while (gen === generation && isFrozen()) {
    await new Promise((resolve) => {
      gateWaiters.push(resolve);
    });
  }
  return gen === generation;
}

function syncHudFromSession(cascade = 1) {
  const stats = session ? session.stats : { score: 0, best: 0, moves: 0 };
  currentCascade = cascade;
  setHud({
    score: stats.score,
    best: stats.best,
    moves: stats.moves,
    cascade,
  });
}

// ---------------------------------------------------------------------------
// Asset preload
// ---------------------------------------------------------------------------

const root = document.documentElement;
root.dataset.assets = 'loading';

const assetsReadyPromise = Promise.all(ASSET_PATHS.map(preloadImage)).then((results) => {
  assetsReady = results.every(Boolean);
  root.dataset.assets = 'ready';
  return assetsReady;
});

// ---------------------------------------------------------------------------
// Feedback helpers
// ---------------------------------------------------------------------------

function finishMoveLastMove(ref) {
  if (ref && ref === lastMove) ref.finished = true;
}

/** Resolve one valid/invalid swap's ordered session events sequentially. */
async function resolveMove({ gen, events, a, b, bestBefore, lastMoveRef }) {
  const instant = isMotionOff();
  try {
    let i = 0;
    while (i < events.length) {
      if (gen !== generation) return;
      if (isFrozen()) {
        if (!(await checkpoint(gen))) return;
      }

      const ev = events[i];
      eventSeq += 1;
      lastEvent = ev.type;

      switch (ev.type) {
        case 'revert': {
          const pending = boardView.animateRevert(ev.a || a, ev.b || b, {
            duration: ANIMATION_MS.revert,
          });
          if (!instant) {
            await pending;
            if (gen !== generation) return;
          }
          // No sync: the board/session state is unchanged. `.is-invalid`
          // remains visible until the next interaction/sync clears it.
          announce('No match — try another swap.');
          break;
        }

        case 'swap': {
          const pending = boardView.animateSwap(ev.a, ev.b, {
            duration: ANIMATION_MS.swap,
          });
          if (!instant) {
            await pending;
            if (gen !== generation) return;
          }
          boardView.sync(ev.board);
          break;
        }

        case 'activate': {
          // Direct special tap/click/keyboard activation: board is unchanged at
          // this beat; sync keeps the DOM aligned before the effect resolves.
          boardView.sync(ev.board);
          const name = specialName(ev.kind) || 'Special candy';
          announce(`${name} activated!`);
          break;
        }

        case 'match': {
          currentCascade = ev.cascade;
          setHud({ score: ev.score, cascade: ev.cascade });
          pulseHudValue('cascade');
          showCombo(ev.cascade, { duration: 1200 });
          const hasLongRun = (ev.runs || []).some(
            (run) => (run.length ?? run.cells?.length ?? 0) >= 4,
          );
          if (hasLongRun) showPug();
          const pending = boardView.playHighFive(ev);
          if (!instant) {
            await pending;
            if (gen !== generation) return;
          }
          boardView.sync(ev.board);
          break;
        }

        case 'fall': {
          // Pair fall + following spawn into one gravity animation.
          let spawnEv = null;
          if (events[i + 1] && events[i + 1].type === 'spawn') {
            spawnEv = events[i + 1];
            i += 1;
          }
          const pending = boardView.animateGravity(ev, spawnEv, {
            fallDuration: ANIMATION_MS.fall,
            spawnDuration: ANIMATION_MS.spawn,
          });
          if (!instant) {
            await pending;
            if (gen !== generation) return;
          }
          break;
        }

        case 'spawn': {
          // Standalone safety (normally consumed by the preceding `fall`).
          boardView.sync(ev.board);
          break;
        }

        case 'cascade-end': {
          currentCascade = 1;
          setHud({ cascade: 1 });
          const newBest = session && session.stats.best > bestBefore;
          const tail = newBest ? ', new best!' : '';
          announce(
            ev.cascades > 1
              ? `Cascade ×${ev.cascades}! +${ev.gained} points. Score ${ev.score}${tail}.`
              : `+${ev.gained} points. Score ${ev.score}${tail}.`,
          );
          break;
        }

        case 'reshuffle': {
          showToast(ev.message, { tone: 'shuffle', duration: 2600 });
          announce(ev.message);
          const pending = boardView.animateReshuffle(ev);
          if (!instant) {
            await pending;
            if (gen !== generation) return;
          }
          break;
        }

        case 'gift': {
          const message =
            ev.kind === 'lucky' ? 'A Lucky Candy appeared!' : 'A Mystery Candy appeared!';
          showToast(message, { tone: 'combo', duration: 2400 });
          announce(message);
          boardView.sync(ev.board);
          break;
        }

        case 'score': {
          currentCascade = 1;
          setHud({
            score: ev.total,
            best: ev.best,
            moves: ev.moves,
            cascade: 1,
          });
          pulseHudValue('score');
          pulseHudValue('moves');
          if (ev.best > bestBefore) pulseHudValue('best');
          break;
        }

        default:
          break;
      }

      i += 1;
    }
  } catch {
    // Defensive recovery: keep DOM and session consistent if a primitive fails.
    if (gen === generation) {
      try {
        boardView.sync(session ? session.board : []);
      } catch {
        /* ignore */
      }
      syncHudFromSession(1);
      announce('Board restored. Try another swap.');
    }
  } finally {
    if (gen === generation) {
      busy = false;
      boardView.root.setAttribute('aria-busy', 'false');
      finishMoveLastMove(lastMoveRef);
    }
  }
}

/**
 * Try to swap two adjacent cells. Sets the input lock synchronously before
 * session.trySwap so no overlapping move can start while events animate.
 * @returns {boolean} true when the swap attempt was accepted and started
 */
function attemptSwap(a, b, source = 'tap') {
  if (!canInteract() || !session) return false;
  if (!areAdjacent(a, b)) return false;
  if (!boardView.getTileAt(a.row, a.col) || !boardView.getTileAt(b.row, b.col)) return false;

  busy = true;
  const gen = generation;
  abortPointerGesture();
  boardView.clearTransientStates();
  boardView.root.setAttribute('aria-busy', 'true');

  const bestBefore = session.stats.best;
  let result;
  try {
    result = trySwap(session, copyCoord(a), copyCoord(b));
  } catch {
    busy = false;
    boardView.root.setAttribute('aria-busy', 'false');
    return false;
  }

  const events = result.events;
  const cascadeEnd = events.find((ev) => ev.type === 'cascade-end');
  const scoreEv = events.find((ev) => ev.type === 'score');

  moveId += 1;
  lastMove = {
    id: moveId,
    ok: result.ok,
    source,
    a: copyCoord(a),
    b: copyCoord(b),
    eventTypes: events.map((ev) => ev.type),
    cascades: cascadeEnd ? cascadeEnd.cascades : 0,
    gained: cascadeEnd ? cascadeEnd.gained : 0,
    score: scoreEv ? scoreEv.total : session.stats.score,
    moves: scoreEv ? scoreEv.moves : session.stats.moves,
    finished: false,
  };
  const moveRef = lastMove;

  // In instant mode resolveMove completes synchronously (no await yields).
  void resolveMove({ gen, events, a: copyCoord(a), b: copyCoord(b), bestBefore, lastMoveRef: moveRef });
  return true;
}

/**
 * Directly activate a special tile at `coord` (tap/click/keyboard). Mirrors
 * attemptSwap's input lock, generation/abort handling and lastMove bookkeeping.
 * Invalid/no-op activations leave the session and HUD untouched.
 * @returns {boolean} true when an activation started
 */
function attemptActivate(coord, source = 'tap') {
  if (!canInteract() || !session) return false;
  if (!coord || !Number.isInteger(coord.row) || !Number.isInteger(coord.col)) return false;
  if (!boardView.getTileAt(coord.row, coord.col)) return false;
  const value = session.board[coord.row]?.[coord.col];
  if (!isSpecial(value)) return false;

  busy = true;
  const gen = generation;
  abortPointerGesture();
  boardView.clearTransientStates();
  boardView.root.setAttribute('aria-busy', 'true');

  const bestBefore = session.stats.best;
  let result;
  try {
    result = tryActivate(session, copyCoord(coord));
  } catch {
    busy = false;
    boardView.root.setAttribute('aria-busy', 'false');
    return false;
  }
  if (!result || !result.ok) {
    busy = false;
    boardView.root.setAttribute('aria-busy', 'false');
    return false;
  }

  const events = result.events;
  const cascadeEnd = events.find((ev) => ev.type === 'cascade-end');
  const scoreEv = events.find((ev) => ev.type === 'score');

  moveId += 1;
  lastMove = {
    id: moveId,
    ok: true,
    source,
    a: copyCoord(coord),
    b: null,
    eventTypes: events.map((ev) => ev.type),
    cascades: cascadeEnd ? cascadeEnd.cascades : 0,
    gained: cascadeEnd ? cascadeEnd.gained : 0,
    score: scoreEv ? scoreEv.total : session.stats.score,
    moves: scoreEv ? scoreEv.moves : session.stats.moves,
    finished: false,
  };
  const moveRef = lastMove;

  void resolveMove({
    gen,
    events,
    a: copyCoord(coord),
    b: null,
    bestBefore,
    lastMoveRef: moveRef,
  });
  return true;
}

/**
 * Find the first legal swap that would create a run of 4 or more equal tiles.
 * Pure probe: each candidate swaps a cloned board, never mutating `board`.
 * @param {(number|null)[][]} board
 * @returns {{a: {row:number,col:number}, b: {row:number,col:number}}|null}
 */
function findFourRunMove(board) {
  if (!Array.isArray(board)) return null;
  let moves;
  try {
    moves = validMoves(board);
  } catch {
    return null;
  }
  for (const move of moves) {
    const clone = board.map((row) => row.slice());
    swapCells(clone, move.a, move.b);
    const hasFour = findMatches(clone).some(
      (run) => (run.length ?? run.cells?.length ?? 0) >= 4,
    );
    if (hasFour) return { a: move.a, b: move.b };
  }
  return null;
}

/**
 * Test/easy 4-combo trigger: play the first legal swap that creates a 4+ run
 * through the real swap path (so scoring/cascades and the pug pop-up happen
 * naturally). If the current board has no 4+ run move, preview the pug
 * pop-up without touching the board or score.
 * @param {string} [source] debug `lastMove.source` label ('combo4' | 'key')
 * @returns {boolean} true when a swap started or the pug preview was shown
 */
function triggerComboFour(source = 'combo4') {
  if (currentScreen() !== 'game' || !session || !canInteract()) return false;
  const move = findFourRunMove(session.board);
  if (move) return attemptSwap(move.a, move.b, source);
  showPug();
  return true;
}

/** Process the initial `ensurePlayable` reshuffle event(s) for a fresh board. */
async function resolveInitialReshuffle(gen, events) {
  const instant = isMotionOff();
  try {
    for (const ev of events) {
      if (gen !== generation) return;
      if (isFrozen()) {
        if (!(await checkpoint(gen))) return;
      }
      eventSeq += 1;
      lastEvent = ev.type;
      if (ev.type === 'reshuffle') {
        showToast(ev.message, { tone: 'shuffle', duration: 2600 });
        announce(ev.message);
        const pending = boardView.animateReshuffle(ev);
        if (!instant) {
          await pending;
          if (gen !== generation) return;
        }
      }
    }
  } catch {
    if (gen === generation) {
      try {
        boardView.sync(session ? session.board : []);
      } catch {
        /* ignore */
      }
      syncHudFromSession(1);
    }
  } finally {
    if (gen === generation) {
      busy = false;
      boardView.root.setAttribute('aria-busy', 'false');
    }
  }
}

// ---------------------------------------------------------------------------
// Fresh game / screens
// ---------------------------------------------------------------------------

function nextSeed() {
  return fixedSeed !== null ? fixedSeed : randomSeed();
}

/**
 * Create a fresh session and enter/restart the game screen.
 * Always bumps `generation` first so any in-flight resolution of a previous
 * game becomes stale immediately and can no longer touch this game's UI.
 */
function startNewGame({ source = 'play' } = {}) {
  generation += 1;
  const gen = generation;

  // Invalidate old work and reset transient input/dialog state.
  releaseGate();
  abortPointerGesture();
  paused = false;
  busy = false;
  if (isDialogOpen(pauseDialog)) closeDialog(pauseDialog);
  if (isDialogOpen(howDialog)) closeDialog(howDialog);
  hideCombo();
  hideToast();
  hidePug();
  currentCascade = 1;
  lastEvent = null;
  lastMove = null;

  const boardOverride = fixtureRequest
    ? fixtureRequest.board.map((row) => row.slice())
    : undefined;
  session = createSession({
    seed: nextSeed(),
    storage,
    ...(boardOverride ? { board: boardOverride } : {}),
  });

  // Dead debug fixtures (or any dead board) are automatically made playable.
  // Normal createBoard output returns [] here without touching anything.
  const initialEvents = ensurePlayable(session);

  boardView.render(session.board);
  // Load match VFX / merged-pose overlays only once the game starts, not on the
  // title screen (keeps the first mobile paint light).
  preloadMatchEffects();
  const firstTile = boardView.getTileAt(0, 0);
  if (firstTile) firstTile.setAttribute('data-autofocus', '');

  syncHudFromSession(1);
  boardView.root.setAttribute(
    'aria-busy',
    initialEvents.length > 0 ? 'true' : 'false',
  );
  showScreen('game', { focus: true });

  if (source === 'play') {
    const best = session.stats.best;
    announce(best > 0 ? `Game started. Best score ${best}.` : 'Game started.');
  } else {
    announce('Fresh board ready.');
  }

  if (initialEvents.length > 0) {
    busy = true;
    void resolveInitialReshuffle(gen, initialEvents);
  }
}

// ---------------------------------------------------------------------------
// Input: pointer gestures (tap / swipe), keyboard and synthetic clicks
// ---------------------------------------------------------------------------

function clearClickGuardSoon() {
  window.setTimeout(() => {
    clickGuard = false;
  }, 0);
}

function armClickGuard() {
  clickGuard = true;
}

function finishPointer(pointer, { release = true } = {}) {
  if (!pointer) return;
  if (activePointer === pointer) activePointer = null;
  if (release && pointer.captured) {
    try {
      if (
        typeof boardView.root.releasePointerCapture === 'function' &&
        (!boardView.root.hasPointerCapture ||
          boardView.root.hasPointerCapture(pointer.id))
      ) {
        boardView.root.releasePointerCapture(pointer.id);
      }
    } catch {
      /* pointer may already be released/cancelled */
    }
  }
  pointer.captured = false;
  clearClickGuardSoon();
}

/** Cancel any active gesture without selecting/tapping (used on restart/pause). */
function abortPointerGesture() {
  if (!activePointer) return;
  const pointer = activePointer;
  activePointer = null;
  pointer.captured = false;
  try {
    if (
      typeof boardView.root.releasePointerCapture === 'function' &&
      (!boardView.root.hasPointerCapture ||
        boardView.root.hasPointerCapture(pointer.id))
    ) {
      boardView.root.releasePointerCapture(pointer.id);
    }
  } catch {
    /* ignore */
  }
  clearClickGuardSoon();
}

function handleTap(coord, source = 'tap') {
  if (!canInteract() || !coord || !session) return;
  const tile = boardView.getTileAt(coord.row, coord.col);
  if (!tile || tile.classList.contains('is-empty')) return;

  // Tapping ANY special tile (action special, Mystery or Lucky) activates it
  // immediately; it is never selected. Swipes/drags still swap (attemptSwap).
  const value = session.board[coord.row]?.[coord.col];
  if (isSpecial(value)) {
    attemptActivate(coord, source);
    return;
  }

  const selected = boardView.getSelection();
  if (!selected) {
    // Starting a new selection also clears stale invalid-swap feedback.
    boardView.clearTransientStates();
    boardView.setSelection(coord);
    return;
  }
  if (selected.row === coord.row && selected.col === coord.col) {
    boardView.clearSelection();
    return;
  }
  if (areAdjacent(selected, coord)) {
    attemptSwap(selected, coord, source);
    return;
  }
  // Tapping a non-adjacent tile moves the selection there.
  boardView.clearTransientStates();
  boardView.setSelection(coord);
}

function onPointerDown(event) {
  if (!canInteract()) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (event.isPrimary === false) return;
  if (activePointer) return; // ignore additional fingers during a gesture

  const coord = boardView.coordFromTarget(event.target);
  if (!coord) return;

  activePointer = {
    id: event.pointerId,
    pointerType: event.pointerType || 'mouse',
    startX: event.clientX,
    startY: event.clientY,
    startCoord: { row: coord.row, col: coord.col },
    moved: false,
    captured: false,
  };
  armClickGuard();

  try {
    if (typeof boardView.root.setPointerCapture === 'function') {
      boardView.root.setPointerCapture(event.pointerId);
      activePointer.captured = true;
    }
  } catch {
    if (activePointer) activePointer.captured = false;
  }
}

function onPointerMove(event) {
  const pointer = activePointer;
  if (!pointer || event.pointerId !== pointer.id) return;
  if (pointer.moved) return;

  const dx = event.clientX - pointer.startX;
  const dy = event.clientY - pointer.startY;
  const rect = boardView.root.getBoundingClientRect();
  const tileW = rect.width / Math.max(1, boardView.cols);
  const tileH = rect.height / Math.max(1, boardView.rows);
  const threshold = Math.max(10, Math.min(tileW, tileH) * 0.34);
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;

  // Crossed the swipe threshold: this gesture is no longer a tap.
  pointer.moved = true;

  let target;
  if (Math.abs(dx) >= Math.abs(dy)) {
    target = {
      row: pointer.startCoord.row,
      col: pointer.startCoord.col + (dx > 0 ? 1 : -1),
    };
  } else {
    target = {
      row: pointer.startCoord.row + (dy > 0 ? 1 : -1),
      col: pointer.startCoord.col,
    };
  }

  if (
    target.row < 0 ||
    target.row >= boardView.rows ||
    target.col < 0 ||
    target.col >= boardView.cols
  ) {
    // Dragged out of the board: suppress the tap, no swap.
    return;
  }

  const from = pointer.startCoord;
  finishPointer(pointer);
  if (event.cancelable) event.preventDefault();
  if (canInteract()) attemptSwap(from, target, 'swipe');
}

function onPointerUp(event) {
  const pointer = activePointer;
  if (!pointer || event.pointerId !== pointer.id) return;
  const { startCoord, moved } = pointer;
  finishPointer(pointer);
  if (!moved && canInteract()) handleTap(startCoord, 'tap');
}

function onPointerCancel(event) {
  const pointer = activePointer;
  if (!pointer || event.pointerId !== pointer.id) return;
  finishPointer(pointer); // abort gesture, no tap
}

function onLostPointerCapture(event) {
  const pointer = activePointer;
  if (!pointer || event.pointerId !== pointer.id) return;
  finishPointer(pointer, { release: false }); // capture lost mid-gesture: abort
}

function onBoardClick(event) {
  // Pointer clicks are already handled in pointerup (and must never double-fire).
  // Keyboard Enter/Space and synthetic (detail === 0) clicks take this path.
  if (event.detail !== 0 || clickGuard) return;
  if (!canInteract()) return;
  const coord = boardView.coordFromTarget(event.target);
  if (!coord) return;
  handleTap(coord, 'keyboard');
}

function onBoardKeyDown(event) {
  if (!canInteract()) return;
  const coord = boardView.coordFromTarget(event.target);
  if (!coord) return;

  const deltas = {
    ArrowUp: { row: -1, col: 0 },
    ArrowDown: { row: 1, col: 0 },
    ArrowLeft: { row: 0, col: -1 },
    ArrowRight: { row: 0, col: 1 },
  };
  const delta = deltas[event.key];
  if (delta) {
    event.preventDefault();
    const row = coord.row + delta.row;
    const col = coord.col + delta.col;
    const next = boardView.getTileAt(row, col);
    if (next && typeof next.focus === 'function') {
      try {
        next.focus({ preventScroll: true });
      } catch {
        next.focus();
      }
    }
    return;
  }
  if (event.key === 'Escape' && boardView.getSelection()) {
    event.preventDefault();
    boardView.clearSelection();
  }
}

// Capture on the board root so window listeners do not need to re-check target.
boardView.root.addEventListener('pointerdown', onPointerDown);
window.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onPointerUp);
window.addEventListener('pointercancel', onPointerCancel);
boardView.root.addEventListener('lostpointercapture', onLostPointerCapture);
window.addEventListener('blur', () => abortPointerGesture());
boardView.root.addEventListener('click', onBoardClick);
boardView.root.addEventListener('keydown', onBoardKeyDown);

// ---------------------------------------------------------------------------
// Buttons, dialogs and pause gate
// ---------------------------------------------------------------------------

let playPending = false;

if (playButton) {
  playButton.addEventListener('click', async () => {
    if (playPending || currentScreen() !== 'title') return;
    playPending = true;
    try {
      await assetsReadyPromise;
      if (currentScreen() !== 'title') return;
      // Respect a dialog the player may have opened while art was decoding.
      if (isDialogOpen(howDialog) || isDialogOpen(pauseDialog)) return;
      startNewGame({ source: 'play' });
    } finally {
      playPending = false;
    }
  });
}

if (restartButton) {
  restartButton.addEventListener('click', () => {
    if (currentScreen() !== 'game' || !session) return;
    startNewGame({ source: 'restart' });
  });
}

if (pauseButton) {
  pauseButton.addEventListener('click', () => {
    if (currentScreen() !== 'game' || !session) return;
    if (isDialogBlocking()) return;
    abortPointerGesture();
    paused = true;
    openDialog(pauseDialog);
  });
}

if (resumeButton) {
  resumeButton.addEventListener('click', () => {
    paused = false;
    closeDialog(pauseDialog);
    releaseGate();
  });
}

if (pauseRestartButton) {
  pauseRestartButton.addEventListener('click', () => {
    paused = false;
    closeDialog(pauseDialog);
    releaseGate();
    startNewGame({ source: 'pause-restart' });
  });
}

function onBlockingDialogClosed() {
  if (!isDialogOpen(pauseDialog)) paused = false;
  releaseGate();
}

if (pauseDialog) {
  pauseDialog.addEventListener('close', onBlockingDialogClosed);
  // If the browser cancels (Escape) we still release on the following close;
  // clearing the explicit flag here keeps state responsive either way.
  pauseDialog.addEventListener('cancel', () => {
    paused = false;
  });
}
if (howDialog) howDialog.addEventListener('close', onBlockingDialogClosed);

if (combo4Button) {
  combo4Button.addEventListener('click', () => {
    triggerComboFour('combo4');
  });
}

// In-game test shortcut: 4 or P triggers the same helper as the test button.
window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.repeat) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (currentScreen() !== 'game') return;
  const key = typeof event.key === 'string' ? event.key : '';
  if (key !== '4' && key.toLowerCase() !== 'p') return;
  if (triggerComboFour('key')) event.preventDefault();
});

// ---------------------------------------------------------------------------
// Read-only debug hook (?debug=1 only)
// ---------------------------------------------------------------------------

function buildDebugSnapshot() {
  const screen = currentScreen();
  const dialogOpen = isDialogBlocking();
  const effectivePaused = paused || (screen === 'game' && dialogOpen);
  const activeSession = session;
  const board = activeSession ? cloneBoard(activeSession.board) : null;
  let legalMoves = [];
  if (activeSession && Array.isArray(activeSession.board)) {
    try {
      legalMoves = validMoves(activeSession.board).map((move) => ({
        a: { row: move.a.row, col: move.a.col },
        b: { row: move.b.row, col: move.b.col },
      }));
    } catch {
      legalMoves = [];
    }
  }
  return {
    screen,
    seed: activeSession ? activeSession.seed : null,
    configuredSeed: fixedSeed,
    fixture: fixtureRequest ? fixtureRequest.kind : null,
    board,
    stats: activeSession ? { ...activeSession.stats } : null,
    legalMoves,
    cascade: currentCascade,
    busy: screen === 'game' ? busy : false,
    paused: screen === 'game' ? effectivePaused : false,
    dialogOpen,
    generation,
    moveId,
    eventSeq,
    lastEvent,
    lastMove: cloneLastMove(lastMove),
    assetsReady,
    voice: getTitleVoiceState(),
    pugVisible: isPugVisible(),
  };
}

if (DEBUG) {
  const snapshot = () => buildDebugSnapshot();
  const debugApi = {
    getState: snapshot,
    snapshot,
  };
  for (const key of [
    'screen',
    'seed',
    'configuredSeed',
    'fixture',
    'board',
    'stats',
    'legalMoves',
    'cascade',
    'busy',
    'paused',
    'dialogOpen',
    'generation',
    'moveId',
    'eventSeq',
    'lastEvent',
    'lastMove',
    'assetsReady',
    'voice',
    'pugVisible',
  ]) {
    Object.defineProperty(debugApi, key, {
      enumerable: true,
      get: () => snapshot()[key],
    });
  }
  Object.freeze(debugApi);
  try {
    Object.defineProperty(window, '__teste', {
      value: debugApi,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  } catch {
    /* extremely unlikely: another script locked the property */
  }
}
