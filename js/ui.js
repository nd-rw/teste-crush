// Teste Crush — DOM presentation & animation primitives (browser only).
//
// This module owns *presentation only*: no game rules and no game state. It is
// designed so js/main.js can stay a thin orchestrator that calls session/engine
// functions and feeds their events into the primitives below.
//
// Public API (summary — see JSDoc on each export for details)
// -----------------------------------------------------------
// Motion:
//   prefersReducedMotion(), isMotionOff(), applyMotionPreference(),
//   motionDuration(ms), wait(ms), ANIMATION_MS
// Screens / HUD / feedback:
//   showScreen('title'|'game', {focus}), currentScreen(),
//   setHud({score,best,cascade,moves}), renderHud(stats),
//   pulseHudValue('score'|'best'|'cascade'|'moves'), pulseElement(el, cls, ms),
//   showCombo(cascade, {text,duration}), hideCombo(),
//   showToast(message, {duration,tone}), hideToast(), announce(message),
//   showPug({duration}), hidePug(), isPugVisible()  (match 4+ celebration)
// Dialogs (native <dialog>, top layer):
//   openDialog(idOrEl), closeDialog(idOrEl), isDialogOpen(idOrEl), initDialogs()
//   Buttons with [data-open-dialog="some-dialog"] and [data-close-dialog] are
//   wired automatically (dialogs also close on backdrop click / Escape).
// Chrome:
//   renderLegend(container, {detail}), renderBrandBuddies(container), initUI()
//   (initUI runs automatically once the DOM is ready: motion preference,
//   legends, brand buddy strips, dialog wiring. It never touches game state.)
// Board / animation:
//   class BoardView(root, {rows, cols}) — builds 64 <button class="tile">
//   elements inside #board, keyed by coordinates, positioned with transforms.
//   tileCoordFromElement(target) — event.target -> {row, col} | null.
//
// BoardView method cheat-sheet
// ----------------------------
//   render(board)                    build tiles from a 2D board (initial paint)
//   sync(board)                      reconcile DOM to board; clears transient
//                                    states (selection, matched, invalid, ...)
//   getTileAt(rowOrCoord, col?), getTiles(), tileCount, rows, cols
//   setSelection(coord|null), clearSelection(), getSelection()
//   clearTransientStates()
//   animateSwap(a, b)                move current DOM tiles a<->b (transform);
//                                    then call sync(swappedBoard)
//   animateRevert(a, b)              invalid-swap bounce; adds `.is-invalid`
//                                    (persists until sync/clearTransientStates)
//   playHighFive(matchEvent, opts?)  high-five beat for match.cleared/runs:
//                                    lean + spark + scale + pop (CSS classes);
//                                    works with runs: [] and special values;
//                                    call sync(matchEvent.board) afterwards
//   animateFall(movements, opts?)    low-level: animate tiles already synced to
//                                    their post-gravity positions
//   animateSpawns(spawns, opts?)     low-level: drop newly synced tiles from top
//   animateGravity(fallEv, spawnEv)  convenience: sync(spawn.board), then play
//                                    fall.movements + spawn.spawns together
//   animateReshuffle(boardOrEvent?)  sync + playful wiggle for reshuffle events
//
// Recommended event -> UI sequence in main.js (one valid swap):
//   swap   : await boardView.animateSwap(ev.a, ev.b); boardView.sync(ev.board)
//            (or simply sync(ev.board) in instant mode)
//   match  : await boardView.playHighFive(ev); boardView.sync(ev.board)
//            showCombo(ev.cascade) / pulseHudValue('cascade')
//   fall + : await boardView.animateGravity(fallEv, spawnEv)  // consumes both
//   spawn    (skip the spawn event in the loop)
//   cascade-end: optional pause / update HUD
//   reshuffle  : showToast(ev.message, {tone:'shuffle'}); announce(ev.message);
//                await boardView.animateReshuffle(ev)
//   score  : setHud({score: ev.total, best: ev.best, moves: ev.moves});
//            pulseHudValue('score')
//   revert : boardView.animateRevert(ev.a, ev.b) (no sync; board is unchanged)
//
// In instant mode (prefers-reduced-motion or ?motion=off → <html data-motion="off">)
// every animation helper resolves immediately without delay; CSS disables all
// animations/transitions. `animateRevert` still marks the two tiles with
// `.is-invalid` so invalid-swap feedback is observable without motion.

import { TILES } from './tiles.js';
import {
  specialKind,
  tileColor,
  isSpecial,
  specialName,
  specialEffectLabel,
  COLOR_BOMB,
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COCONUT_WHEEL,
  COLORING,
  MYSTERY,
  LUCKY,
} from './specials.js';

/** Animation durations (ms) shared by the JS helpers and CSS defaults. */
export const ANIMATION_MS = Object.freeze({
  swap: 150,
  revert: 240,
  highFive: 420,
  fall: 230,
  spawn: 260,
  reshuffle: 420,
});

const VFX_NAMES = Object.freeze([
  'burst', 'sparkle', 'hearts', 'bubbles', 'swirl', 'puff',
  'confetti', 'stars', 'zap', 'ring', 'twinkles', 'rainbow',
]);

/** Generated match-effect images (preloaded after the title art is ready). */
export const MATCH_EFFECT_PATHS = Object.freeze([
  ...VFX_NAMES.map((name) => `art/vfx/${name}.png`),
  ...TILES.map((tile) => `art/merged/${tile.key}.png`),
]);

// Inline SVG badges for special candies (no extra image assets, legible at 44px).
const SPECIAL_BADGE_SVG = Object.freeze({
  [STRIPED_ROW]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4" y="5.5" width="16" height="3.4" rx="1.7" fill="#4a2b2b"/><rect x="4" y="10.3" width="16" height="3.4" rx="1.7" fill="#ff8a75"/><rect x="4" y="15.1" width="16" height="3.4" rx="1.7" fill="#4a2b2b"/></svg>',
  [STRIPED_COL]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5.5" y="4" width="3.4" height="16" rx="1.7" fill="#4a2b2b"/><rect x="10.3" y="4" width="3.4" height="16" rx="1.7" fill="#ff8a75"/><rect x="15.1" y="4" width="3.4" height="16" rx="1.7" fill="#4a2b2b"/></svg>',
  [WRAPPED]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6-5.4-2.8-5.4 2.8 1-6-4.4-4.3 6.1-.9z" fill="#ffd66b" stroke="#4a2b2b" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.1" fill="#fff7d6" stroke="#4a2b2b" stroke-width="1.2"/></svg>',
  [FISH]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 12.2c3.1-4.3 8.4-4.3 12.6 0-4.2 4.3-9.5 4.3-12.6 0z" fill="#7fd3ff" stroke="#2f5d7a" stroke-width="1.7" stroke-linejoin="round"/><path d="M15.2 12.2l5.1-3.2v6.4z" fill="#7fd3ff" stroke="#2f5d7a" stroke-width="1.7" stroke-linejoin="round"/><circle cx="7.3" cy="11.3" r="1.1" fill="#2f5d7a"/></svg>',
  [COLOR_BOMB]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.6l2.2 6.9 6.8 2.2-6.8 2.2L12 20.8l-2.2-6.9L3 11.7l6.8-2.2z" fill="#fff" stroke="#4a2b2b" stroke-width="1.5" stroke-linejoin="round"/><path d="M18.6 3.4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" fill="#fff7c2"/></svg>',
  [COCONUT_WHEEL]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.4" fill="#fff3d6" stroke="#6e4a22" stroke-width="1.8"/><path d="M12 3.6v16.8M3.6 12h16.8M6.1 6.1l11.8 11.8M17.9 6.1L6.1 17.9" stroke="#6e4a22" stroke-width="1.4" stroke-linecap="round"/><circle cx="12" cy="12" r="2.5" fill="#d9a35b" stroke="#6e4a22" stroke-width="1.4"/></svg>',
  [COLORING]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.2c3.8 4.7 5.9 7.7 5.9 10.6a5.9 5.9 0 0 1-11.8 0c0-2.9 2.1-5.9 5.9-10.6z" fill="#fff" stroke="#4a2b2b" stroke-width="1.6" stroke-linejoin="round"/><path d="M9.3 14.2c1.7-2.2 3.7-2.2 5.4 0" fill="none" stroke="#ff8a75" stroke-width="1.7" stroke-linecap="round"/></svg>',
  [MYSTERY]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.6 9.2a3.5 3.5 0 1 1 5.5 2.8c-1.2.8-2.1 1.5-2.1 3" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/><circle cx="12" cy="18.1" r="1.55" fill="#fff"/></svg>',
  [LUCKY]:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4.8 12.6l4.5 4.2L19.2 6.9" fill="none" stroke="#7a4a12" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M18.6 3.2l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" fill="#fff7c2" stroke="#7a4a12" stroke-width="0.8" stroke-linejoin="round"/></svg>',
});

let effectsPreloaded = false;

/** Warm the generated VFX and merged-pose images once, off the critical path. */
export function preloadMatchEffects() {
  if (effectsPreloaded || typeof Image === 'undefined') return;
  effectsPreloaded = true;
  for (const src of MATCH_EFFECT_PATHS) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }
}

const SCREEN_ELEMENTS = Object.freeze({
  title: 'title-screen',
  game: 'game-screen',
});

const HUD_FIELDS = Object.freeze({
  score: { id: 'score', format: (v) => String(v) },
  best: { id: 'best-score', format: (v) => String(v) },
  cascade: { id: 'cascade', format: (v) => (typeof v === 'string' && v.startsWith('×') ? v : `×${v}`) },
  moves: { id: 'moves', format: (v) => String(v) },
});

// ---------------------------------------------------------------------------
// Motion preference
// ---------------------------------------------------------------------------

/** True when the OS/browser asks for reduced motion. */
export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** True when animations should be instant (?motion=off or reduced motion). */
export function isMotionOff() {
  if (typeof document === 'undefined') return true;
  return document.documentElement.dataset.motion === 'off' || prefersReducedMotion();
}

/** Convert a nominal duration to the effective duration (0 in instant mode). */
export function motionDuration(ms) {
  return isMotionOff() ? 0 : Math.max(0, Number(ms) || 0);
}

/** Promise-based wait that resolves immediately in instant mode. */
export function wait(ms) {
  const d = motionDuration(ms);
  return d > 0 ? new Promise((resolve) => setTimeout(resolve, d)) : Promise.resolve();
}

let motionListenerBound = false;

function querySaysMotionOff() {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('motion') === 'off';
  } catch {
    return false;
  }
}

/**
 * Reconcile <html data-motion> with the URL (?motion=off) and the
 * prefers-reduced-motion media query. Returns true when motion is off.
 */
export function applyMotionPreference() {
  if (typeof document === 'undefined') return true;
  const off = querySaysMotionOff() || prefersReducedMotion();
  const root = document.documentElement;
  if (off) root.dataset.motion = 'off';
  else if (root.dataset.motion === 'off') root.dataset.motion = 'on';
  return off;
}

function setupMotionListener() {
  if (motionListenerBound || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  motionListenerBound = true;
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onChange = () => applyMotionPreference();
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
  else if (typeof mq.addListener === 'function') mq.addListener(onChange);
}

// ---------------------------------------------------------------------------
// Small DOM utilities
// ---------------------------------------------------------------------------

function resolveElement(target) {
  if (!target) return null;
  if (typeof target === 'string') return document.getElementById(target);
  return target;
}

function toCoord(a, b) {
  if (a && typeof a === 'object') return { row: Number(a.row), col: Number(a.col) };
  return { row: Number(a), col: Number(b) };
}

function coordKey(coord) {
  return `${coord.row},${coord.col}`;
}

function translateFor(row, col) {
  return `translate(${col * 100}%, ${row * 100}%)`;
}

function normalizeCoord(coord) {
  if (!coord || typeof coord !== 'object') return null;
  const row = Number(coord.row);
  const col = Number(coord.col);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  return { row, col };
}

/**
 * Turn any event target inside a tile button into its board coordinate.
 * Works with the tile button, its <img>, or its inner spans.
 * @param {EventTarget|null} target
 * @returns {{row: number, col: number}|null}
 */
export function tileCoordFromElement(target) {
  if (!target || typeof target.closest !== 'function') return null;
  const el = target.closest('.tile[data-row][data-col]');
  if (!el) return null;
  const row = Number(el.dataset.row);
  const col = Number(el.dataset.col);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  return { row, col };
}

/**
 * Low-level WAAPI helper: animate an element and resolve when finished.
 * Resolves immediately (without animating) in instant mode / without WAAPI.
 */
function animateElement(el, keyframes, options = {}) {
  if (!el || isMotionOff() || typeof el.animate !== 'function') return Promise.resolve();
  const duration = Number(options.duration) || 0;
  if (duration <= 0) return Promise.resolve();
  let anim;
  try {
    anim = el.animate(keyframes, {
      duration,
      delay: Number(options.delay) || 0,
      easing: options.easing || 'ease',
      fill: options.fill || 'none',
      iterations: 1,
    });
  } catch {
    return Promise.resolve();
  }
  return anim.finished.then(
    () => {
      try {
        anim.cancel();
      } catch {
        /* already gone */
      }
    },
    () => {
      /* cancelled (e.g. sync interrupted the animation) */
    },
  );
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

/**
 * Show the title or game screen (hides the other) and record it on
 * <html data-screen="title|game">. Pure CSS handles all layout changes.
 * @param {'title'|'game'|'title-screen'|'game-screen'} name
 * @param {{focus?: boolean}} [options] focus the screen's [data-autofocus]
 *   control (or first button) when true. Defaults to false so callers decide.
 * @returns {HTMLElement|null} the active screen element
 */
export function showScreen(name, { focus = false } = {}) {
  if (typeof document === 'undefined') return null;
  const key = name === 'title-screen' ? 'title' : name === 'game-screen' ? 'game' : name;
  if (!Object.prototype.hasOwnProperty.call(SCREEN_ELEMENTS, key)) {
    throw new RangeError(`showScreen: unknown screen "${String(name)}"`);
  }
  for (const [screenKey, id] of Object.entries(SCREEN_ELEMENTS)) {
    const el = document.getElementById(id);
    if (!el) continue;
    const active = screenKey === key;
    el.hidden = !active;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-hidden', active ? 'false' : 'true');
  }
  document.documentElement.dataset.screen = key;
  const activeEl = document.getElementById(SCREEN_ELEMENTS[key]);
  if (focus && activeEl) {
    const target =
      activeEl.querySelector('[data-autofocus]') ||
      activeEl.querySelector('button:not([disabled])') ||
      activeEl;
    if (target && typeof target.focus === 'function') {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  }
  return activeEl;
}

/** Current screen key ('title' or 'game') from <html data-screen>. */
export function currentScreen() {
  if (typeof document === 'undefined') return 'title';
  return document.documentElement.dataset.screen || 'title';
}

// ---------------------------------------------------------------------------
// HUD + feedback helpers (toast, announcer, combo)
// ---------------------------------------------------------------------------

/**
 * Update one or more HUD values by field name. Unspecified fields are left
 * untouched and DOM writes are skipped when the text has not changed.
 * @param {{score?: number|string, best?: number|string, cascade?: number|string, moves?: number|string}} values
 * @returns {object} the subset of values that were applied
 */
export function setHud(values = {}) {
  const applied = {};
  if (typeof document === 'undefined' || !values || typeof values !== 'object') return applied;
  for (const [field, raw] of Object.entries(values)) {
    const spec = HUD_FIELDS[field];
    if (!spec || raw === undefined || raw === null) continue;
    const el = document.getElementById(spec.id);
    if (!el) continue;
    const text = spec.format(raw);
    if (el.textContent !== text) el.textContent = text;
    applied[field] = raw;
  }
  return applied;
}

/**
 * Convenience wrapper for a session.stats snapshot.
 * Accepts {score, best, moves, cascade}; `cascade` affects only the #cascade
 * display (the caller decides whether that is the current or largest cascade).
 * @param {{score?: number, best?: number, moves?: number, cascade?: number, largestCascade?: number}} stats
 */
export function renderHud(stats = {}) {
  const values = {};
  if (!stats || typeof stats !== 'object') return setHud(values);
  if (stats.score !== undefined) values.score = stats.score;
  if (stats.best !== undefined) values.best = stats.best;
  if (stats.moves !== undefined) values.moves = stats.moves;
  if (stats.cascade !== undefined) values.cascade = stats.cascade;
  else if (stats.largestCascade !== undefined) values.cascade = Math.max(1, stats.largestCascade);
  return setHud(values);
}

const pulseTimers = new WeakMap();

/**
 * Briefly add a CSS state class to an element (used for `.is-bumped` HUD
 * pulses). Safe to call repeatedly; restarts the class and clears its timer.
 * @param {Element|null} el
 * @param {string} [className]
 * @param {number} [ms]
 * @returns {Element|null}
 */
export function pulseElement(el, className = 'is-bumped', ms = 420) {
  if (!el || typeof el.classList === 'undefined') return null;
  if (typeof el.animate === 'function' && className === 'is-bumped' && !isMotionOff()) {
    // retrigger CSS animation
    el.classList.remove(className);
    void el.offsetWidth;
  }
  el.classList.add(className);
  const prev = pulseTimers.get(el);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    el.classList.remove(className);
    pulseTimers.delete(el);
  }, Math.max(60, Number(ms) || 420));
  pulseTimers.set(el, timer);
  return el;
}

/**
 * Pulse a HUD card for a field ('score' | 'best' | 'cascade' | 'moves').
 * Returns the pulsed element (or null when not found).
 */
export function pulseHudValue(field, { duration = 420 } = {}) {
  const spec = HUD_FIELDS[field];
  if (!spec || typeof document === 'undefined') return null;
  const valueEl = document.getElementById(spec.id);
  if (!valueEl) return null;
  const card = valueEl.closest('.hud-card') || valueEl;
  return pulseElement(card, 'is-bumped', duration);
}

let comboTimer = null;

/**
 * Show the floating combo / cascade banner over the board (#combo).
 * @param {number|string} cascade 1-based cascade depth (or pass {text})
 * @param {{text?: string, duration?: number}} [options]
 *   Default text: 'Cascade ×N!' for N > 1, otherwise 'High five!'.
 */
export function showCombo(cascade = 1, { text, duration = 1400 } = {}) {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('combo');
  if (!el) return null;
  // Instant mode has no scroll-time; a lingering transient banner would just
  // freeze over the board in screenshots and for reduced-motion players.
  if (isMotionOff()) {
    el.classList.remove('is-visible');
    return el;
  }
  const n = typeof cascade === 'number' ? cascade : Number(cascade);
  const label = text ?? (Number.isFinite(n) && n > 1 ? `Cascade ×${n}!` : 'High five!');
  el.textContent = label;
  el.classList.remove('is-visible');
  void el.offsetWidth; // restart the CSS pop when called repeatedly
  el.classList.add('is-visible');
  if (comboTimer) clearTimeout(comboTimer);
  comboTimer = setTimeout(
    () => {
      el.classList.remove('is-visible');
      comboTimer = null;
    },
    Math.max(200, Number(duration) || 1400),
  );
  return el;
}

/** Hide the combo banner immediately. */
export function hideCombo() {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('combo');
  if (el) el.classList.remove('is-visible');
  if (comboTimer) {
    clearTimeout(comboTimer);
    comboTimer = null;
  }
}

let toastTimer = null;

/**
 * Show the friendly toast (#toast, role=status / aria-live=polite).
 * @param {string} message
 * @param {{duration?: number, tone?: 'info'|'shuffle'|'combo'|string}} [options]
 */
export function showToast(message, { duration = 2400, tone = 'info' } = {}) {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('toast');
  if (!el) return null;
  el.textContent = String(message ?? '');
  el.dataset.tone = tone;
  el.setAttribute('aria-hidden', 'false');
  el.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      el.classList.remove('is-visible');
      el.setAttribute('aria-hidden', 'true');
      toastTimer = null;
    },
    Math.max(400, Number(duration) || 2400),
  );
  return el;
}

/** Hide the toast immediately. */
export function hideToast() {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('toast');
  if (el) {
    el.classList.remove('is-visible');
    el.setAttribute('aria-hidden', 'true');
  }
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
}

let pugTimer = null;

/**
 * Pop up the match-4+ pug animation (transparent animated WebP) for a few seconds.
 * Works in instant/reduced-motion mode too (the timeout still applies).
 * @param {{duration?: number}} [options]
 * @returns {Element|null}
 */
export function showPug({ duration = 3200 } = {}) {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('pug-overlay');
  if (!el) return null;
  if (pugTimer) clearTimeout(pugTimer);
  el.setAttribute('aria-hidden', 'false');
  el.classList.remove('is-visible');
  void el.offsetWidth; // restart the `.is-visible` transition
  el.classList.add('is-visible');
  announce('A cute pug pops up to celebrate a match of four.');
  pugTimer = setTimeout(
    () => {
      el.classList.remove('is-visible');
      el.setAttribute('aria-hidden', 'true');
      pugTimer = null;
    },
    Math.max(300, Number(duration) || 3200),
  );
  return el;
}

/** Hide the pug immediately (e.g. on restart). */
export function hidePug() {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('pug-overlay');
  if (el) {
    el.classList.remove('is-visible');
    el.setAttribute('aria-hidden', 'true');
  }
  if (pugTimer) {
    clearTimeout(pugTimer);
    pugTimer = null;
  }
}

/** True while the pug pop-up is showing. */
export function isPugVisible() {
  if (typeof document === 'undefined') return false;
  const el = document.getElementById('pug-overlay');
  return Boolean(el && el.classList.contains('is-visible'));
}

let announceTimer = null;

/**
 * Polite screen-reader announcement via the visually hidden #announcer.
 * (Sightings users use showToast; this is for extra spoken context.)
 * @param {string} message
 */
export function announce(message) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('announcer');
  if (!el) return;
  const text = String(message ?? '');
  el.textContent = '';
  if (announceTimer) clearTimeout(announceTimer);
  if (!text) return;
  announceTimer = setTimeout(() => {
    el.textContent = text;
    announceTimer = null;
  }, 20);
}

// ---------------------------------------------------------------------------
// Dialogs (native <dialog>)
// ---------------------------------------------------------------------------

/**
 * Open a <dialog> in the top layer (showModal, with a fallback for browsers
 * without it). Focuses [data-autofocus] inside it when present.
 * @param {string|HTMLDialogElement} target id or element
 * @returns {HTMLDialogElement|null}
 */
export function openDialog(target) {
  if (typeof document === 'undefined') return null;
  const dialog = resolveElement(target);
  if (!dialog) return null;
  if (dialog.open) return dialog;
  if (typeof dialog.showModal === 'function') {
    try {
      dialog.showModal();
    } catch {
      dialog.setAttribute('open', '');
    }
  } else {
    dialog.setAttribute('open', '');
  }
  const auto = dialog.querySelector('[data-autofocus]');
  if (auto && typeof auto.focus === 'function') {
    try {
      auto.focus({ preventScroll: true });
    } catch {
      auto.focus();
    }
  }
  return dialog;
}

/**
 * Close a <dialog> if open (uses the native close() so focus is restored).
 * @param {string|HTMLDialogElement} target id or element
 * @returns {HTMLDialogElement|null}
 */
export function closeDialog(target) {
  if (typeof document === 'undefined') return null;
  const dialog = resolveElement(target);
  if (!dialog) return null;
  if (dialog.open && typeof dialog.close === 'function') {
    try {
      dialog.close();
    } catch {
      dialog.removeAttribute('open');
    }
  } else {
    dialog.removeAttribute('open');
  }
  return dialog;
}

/** True when the dialog is currently open. */
export function isDialogOpen(target) {
  if (typeof document === 'undefined') return false;
  const dialog = resolveElement(target);
  if (!dialog) return false;
  return dialog.open === true || dialog.hasAttribute('open');
}

let dialogsWired = false;

/**
 * Wire declarative dialog controls once:
 *   • [data-open-dialog="id"] buttons open that dialog (closing the dialog they
 *     live in first, so pause → how-to-play works cleanly);
 *   • [data-close-dialog] buttons close their enclosing <dialog>;
 *   • clicking the backdrop (the <dialog> element itself, outside its card)
 *     closes the dialog. Escape works natively.
 * Called automatically by initUI().
 */
export function initDialogs() {
  if (dialogsWired || typeof document === 'undefined') return;
  dialogsWired = true;
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    const opener = target.closest('[data-open-dialog]');
    if (opener) {
      const dialogId = opener.getAttribute('data-open-dialog');
      if (dialogId) {
        event.preventDefault();
        const current = opener.closest('dialog');
        if (current && current.id !== dialogId) closeDialog(current);
        openDialog(dialogId);
      }
      return;
    }

    const closer = target.closest('[data-close-dialog]');
    if (closer) {
      const dialog = closer.closest('dialog');
      if (dialog) {
        event.preventDefault();
        closeDialog(dialog);
      }
      return;
    }

    // Click landing on the <dialog> itself (not its card content) = backdrop.
    if (target.tagName === 'DIALOG' && target.open) {
      closeDialog(target);
    }
  });
}

// ---------------------------------------------------------------------------
// Chrome: legends + brand buddy strips
// ---------------------------------------------------------------------------

/**
 * Render the six-buddy legend from js/tiles.js into a container.
 * @param {string|Element} container element or id
 * @param {{detail?: boolean}} [options] detail=true also shows the body colour
 * @returns {Element|null}
 */
export function renderLegend(container, { detail = false } = {}) {
  if (typeof document === 'undefined') return null;
  const el = resolveElement(container);
  if (!el) return null;
  const frag = document.createDocumentFragment();
  for (const tile of TILES) {
    const item = document.createElement('div');
    item.className = 'legend-item';
    item.dataset.value = String(tile.id);
    item.style.setProperty('--tile-color', tile.color);
    item.title = `${tile.name}: ${tile.mood} · ${tile.accessory}`;

    const avatar = document.createElement('span');
    avatar.className = 'legend-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.src = tile.sprite;
    img.alt = '';
    img.width = 64;
    img.height = 64;
    img.draggable = false;
    img.decoding = 'async';
    avatar.appendChild(img);

    const copy = document.createElement('span');
    copy.className = 'legend-copy';
    const name = document.createElement('span');
    name.className = 'legend-name';
    name.textContent = tile.name;
    copy.appendChild(name);
    if (detail) {
      const note = document.createElement('span');
      note.className = 'legend-note';
      note.textContent = tile.bodyColor;
      copy.appendChild(note);
    }

    item.append(avatar, copy);
    frag.appendChild(item);
  }
  el.replaceChildren(frag);
  return el;
}

/**
 * Render the six mini buddy sprites into a [data-brand-buddies] strip.
 * @param {string|Element} container element or id
 * @returns {Element|null}
 */
export function renderBrandBuddies(container) {
  if (typeof document === 'undefined') return null;
  const el = resolveElement(container);
  if (!el) return null;
  const frag = document.createDocumentFragment();
  for (const tile of TILES) {
    const img = document.createElement('img');
    img.src = tile.sprite;
    img.alt = '';
    img.width = 48;
    img.height = 48;
    img.draggable = false;
    img.decoding = 'async';
    img.dataset.value = String(tile.id);
    frag.appendChild(img);
  }
  el.replaceChildren(frag);
  return el;
}

let uiInitialized = false;

/**
 * Initialize static chrome: motion preference + listener, legend grids,
 * brand buddy strips and dialog wiring. Idempotent; runs automatically once
 * the DOM is ready (so importing this module is enough). Never renders a
 * board or changes HUD/game state.
 * @returns {boolean}
 */
export function initUI() {
  if (typeof document === 'undefined') return false;
  applyMotionPreference();
  setupMotionListener();
  initDialogs();
  if (uiInitialized) return true;
  uiInitialized = true;
  document.querySelectorAll('[data-legend]').forEach((el) => {
    renderLegend(el, { detail: el.dataset.legend === 'detail' });
  });
  document.querySelectorAll('[data-brand-buddies]').forEach((el) => {
    renderBrandBuddies(el);
  });
  return true;
}

// ---------------------------------------------------------------------------
// BoardView — transforms-based tile renderer + animation primitives
// ---------------------------------------------------------------------------

/**
 * @typedef {{row: number, col: number}} Cell
 * @typedef {(number|null)[][]} Board
 */

/**
 * DOM view of the match-3 board.
 *
 * Tiles are `<button class="tile" data-row data-col data-value>` elements
 * absolutely positioned inside the square `#board` root. Position is driven
 * exclusively by CSS custom properties `--row` / `--col` (transform: translate),
 * never by animating top/left. Each tile contains a `.tile-art` span with the
 * buddy's `_256.png` sprite (plus `.tile-special` inline-SVG badge for special
 * codes; Color Bomb uses a CSS candy ball with no sprite) and a `.tile-spark`
 * overlay used by the high-five. Special tiles also carry
 * `data-special="<kind>"` and an aria-label describing their effect.
 */
export class BoardView {
  /**
   * @param {string|HTMLElement} root `#board` element (or its id)
   * @param {{rows?: number, cols?: number}} [options]
   */
  constructor(root, options = {}) {
    const el = typeof root === 'string' ? document.getElementById(root) : root;
    if (!el) throw new Error('BoardView: board root element was not found');
    this.root = el;
    this.root.classList.add('board');
    this.fxLayer =
      (el.closest && el.closest('.board-frame')?.querySelector('.fx-layer')) ||
      el.parentElement?.querySelector('.fx-layer') ||
      null;
    this.rows = Number.isInteger(options.rows) && options.rows > 0 ? options.rows : 8;
    this.cols = Number.isInteger(options.cols) && options.cols > 0 ? options.cols : 8;
    this._fxTimers = new Set();
    /** @type {HTMLButtonElement[][]} */
    this._tiles = [];
    /** @type {HTMLButtonElement[]} */
    this._flat = [];
    /** @type {Cell|null} */
    this._selected = null;
    this._reshuffleRun = 0;
    this.root.style.setProperty('--rows', String(this.rows));
    this.root.style.setProperty('--cols', String(this.cols));
  }

  /** Number of rendered tile buttons. */
  get tileCount() {
    return this._flat.length;
  }

  /** Flat copy of all tile button elements (row-major). */
  getTiles() {
    return this._flat.slice();
  }

  /**
   * Build (or rebuild) all tile buttons from a 2D board. Coordinates are
   * zero-based {row, col}; values map to TILES[id] (null = empty/hole).
   * @param {Board} board
   * @returns {this}
   */
  render(board = []) {
    const rows = Array.isArray(board) ? board.length : 0;
    const cols = rows > 0 && Array.isArray(board[0]) ? board[0].length : this.cols;
    this.rows = rows || this.rows;
    this.cols = cols || this.cols;
    this.root.style.setProperty('--rows', String(this.rows));
    this.root.style.setProperty('--cols', String(this.cols));
    this.root.dataset.rows = String(this.rows);
    this.root.dataset.cols = String(this.cols);
    this._reshuffleRun += 1; // invalidate any pending reshuffle cleanup
    this.root.classList.remove('is-reshuffling');

    const frag = document.createDocumentFragment();
    this._tiles = [];
    this._flat = [];
    this._selected = null;

    for (let r = 0; r < rows; r++) {
      const rowEls = [];
      for (let c = 0; c < this.cols; c++) {
        const value = Array.isArray(board[r]) ? board[r][c] : null;
        const btn = this._createTile(r, c, value);
        rowEls.push(btn);
        this._flat.push(btn);
        frag.appendChild(btn);
      }
      this._tiles.push(rowEls);
    }
    this.root.replaceChildren(frag);
    this._clearEffects();
    return this;
  }

  /**
   * Reconcile the existing DOM tiles with a new board state (values, sprites,
   * accessible labels), clearing transient classes/vars and any selection.
   * Rebuilds from scratch only when dimensions change or nothing is rendered.
   * @param {Board} board
   * @returns {this}
   */
  sync(board) {
    if (!Array.isArray(board) || board.length === 0) return this;
    this._reshuffleRun += 1; // invalidate any pending reshuffle cleanup
    const rows = board.length;
    const cols = Array.isArray(board[0]) ? board[0].length : 0;
    if (
      rows !== this.rows ||
      cols !== this.cols ||
      this._tiles.length !== rows ||
      !this._tiles[0] ||
      this._tiles[0].length !== cols
    ) {
      return this.render(board);
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const btn = this._tiles[r][c];
        this._resetTileState(btn);
        this._applyValue(btn, r, c, board[r][c]);
      }
    }
    this._selected = null;
    this.root.classList.remove('is-reshuffling');
    return this;
  }

  /**
   * Cancel running animations and clear transient visual states (selection,
   * `.is-matched`, `.is-invalid`, custom animation vars) without changing
   * tile values. Useful e.g. when starting a fresh selection.
   */
  clearTransientStates() {
    for (const btn of this._flat) this._resetTileState(btn);
    this._selected = null;
    this.root.classList.remove('is-reshuffling');
    return this;
  }

  /** @returns {HTMLButtonElement|null} */
  getTileAt(rowOrCoord, col) {
    const coord = toCoord(rowOrCoord, col);
    if (!Number.isInteger(coord.row) || !Number.isInteger(coord.col)) return null;
    return this._tiles[coord.row]?.[coord.col] ?? null;
  }

  /** Event target -> coordinate, but only when it belongs to this board. */
  coordFromTarget(target) {
    const el = target && typeof target.closest === 'function' ? target.closest('.tile[data-row][data-col]') : null;
    if (!el || !this.root.contains(el)) return null;
    return tileCoordFromElement(el);
  }

  /** @returns {Cell|null} copy of the selected coordinate */
  getSelection() {
    return this._selected ? { ...this._selected } : null;
  }

  /**
   * Select a tile (adds `.is-selected`, aria-pressed="true"); pass null to
   * clear. Selecting an empty/nonexistent tile clears the selection.
   * @param {Cell|null} coord
   * @returns {HTMLButtonElement|null} the selected tile element
   */
  setSelection(coord) {
    const next = normalizeCoord(coord);
    const nextEl = next ? this.getTileAt(next.row, next.col) : null;
    if (!next || !nextEl || nextEl.classList.contains('is-empty')) {
      this.clearSelection();
      return null;
    }
    if (this._selected) {
      const prevEl = this.getTileAt(this._selected.row, this._selected.col);
      if (prevEl) {
        prevEl.classList.remove('is-selected');
        prevEl.setAttribute('aria-pressed', 'false');
      }
    }
    if (this._selected && this._selected.row === next.row && this._selected.col === next.col) {
      // Re-selecting the same tile is a no-op (keeps it selected).
      nextEl.classList.add('is-selected');
      nextEl.setAttribute('aria-pressed', 'true');
      return nextEl;
    }
    this._selected = next;
    nextEl.classList.add('is-selected');
    nextEl.setAttribute('aria-pressed', 'true');
    return nextEl;
  }

  /** Clear the current selection. */
  clearSelection() {
    if (this._selected) {
      const prevEl = this.getTileAt(this._selected.row, this._selected.col);
      if (prevEl) {
        prevEl.classList.remove('is-selected');
        prevEl.setAttribute('aria-pressed', 'false');
      }
    }
    this._selected = null;
    return this;
  }

  /**
   * Animate the current DOM tiles at a and b swapping places (transform only).
   * DOM data/values are not changed: call sync(swappedBoard) afterwards.
   * No-op promise in instant mode.
   * @param {Cell} a
   * @param {Cell} b
   * @param {{duration?: number, easing?: string}} [options]
   * @returns {Promise<void>}
   */
  animateSwap(a, b, { duration = ANIMATION_MS.swap, easing = 'cubic-bezier(.3,.9,.35,1.15)' } = {}) {
    const ca = toCoord(a);
    const cb = toCoord(b);
    const elA = this.getTileAt(ca);
    const elB = this.getTileAt(cb);
    if (!elA || !elB || isMotionOff()) return Promise.resolve();
    const prevA = elA.style.zIndex;
    const prevB = elB.style.zIndex;
    elA.style.zIndex = '6';
    elB.style.zIndex = '6';
    const pA = animateElement(
      elA,
      [{ transform: translateFor(ca.row, ca.col) }, { transform: translateFor(cb.row, cb.col) }],
      { duration, easing },
    );
    const pB = animateElement(
      elB,
      [{ transform: translateFor(cb.row, cb.col) }, { transform: translateFor(ca.row, ca.col) }],
      { duration, easing },
    );
    return Promise.all([pA, pB]).then(() => {
      if (elA.isConnected) elA.style.zIndex = prevA;
      if (elB.isConnected) elB.style.zIndex = prevB;
    });
  }

  /**
   * Invalid-swap feedback: tiles near-miss each other and bounce back, and both
   * receive the `.is-invalid` class (kept until the next sync() or
   * clearTransientStates(), so tests/UI can observe it even in instant mode).
   * @param {Cell} a
   * @param {Cell} b
   * @param {{duration?: number}} [options]
   * @returns {Promise<void>}
   */
  animateRevert(a, b, { duration = ANIMATION_MS.revert } = {}) {
    const ca = toCoord(a);
    const cb = toCoord(b);
    const elA = this.getTileAt(ca);
    const elB = this.getTileAt(cb);
    if (!elA || !elB) return Promise.resolve();
    elA.classList.add('is-invalid');
    elB.classList.add('is-invalid');
    if (isMotionOff()) return Promise.resolve();

    const mix = (from, to, t) =>
      translateFor(from.row + (to.row - from.row) * t, from.col + (to.col - from.col) * t);
    const frames = (from, to) => [
      { transform: translateFor(from.row, from.col), offset: 0 },
      { transform: mix(from, to, 0.42), offset: 0.36 },
      { transform: mix(from, to, -0.07), offset: 0.66 },
      { transform: mix(from, to, 0.03), offset: 0.84 },
      { transform: translateFor(from.row, from.col), offset: 1 },
    ];
    const prevA = elA.style.zIndex;
    const prevB = elB.style.zIndex;
    elA.style.zIndex = '6';
    elB.style.zIndex = '6';
    const pA = animateElement(elA, frames(ca, cb), { duration, easing: 'ease-in-out' });
    const pB = animateElement(elB, frames(cb, ca), { duration, easing: 'ease-in-out' });
    return Promise.all([pA, pB]).then(() => {
      if (elA.isConnected) elA.style.zIndex = prevA;
      if (elB.isConnected) elB.style.zIndex = prevB;
    });
  }

  /**
   * High-five match beat: every cleared tile leans toward its run's centre,
   * flashes a spark, scales up ("merges") and pops. Uses CSS animations on the
   * inner `.tile-art` / `.tile-spark` (transform + opacity only). Classes stay
   * on the tiles until sync() is called with the cleared board.
   *
   * @param {{cleared?: Array<Cell & {value?: number}>, runs?: Array<{orientation?: string, cells?: Cell[]}>, cells?: Cell[]}} match
   *   a session `match` event (or any object with cleared/runs)
   * @param {{duration?: number, stagger?: number}} [options]
   *   duration = per-tile beat length (default 520ms), stagger = per-tile delay
   *   in cleared order (default 28ms).
   * @returns {Promise<void>} resolves when the whole beat has finished
   */
  playHighFive(match = {}, { duration = ANIMATION_MS.highFive, stagger = 28 } = {}) {
    const cleared = Array.isArray(match?.cleared) ? match.cleared : Array.isArray(match?.cells) ? match.cells : [];
    const runs = Array.isArray(match?.runs) ? match.runs : [];
    if (cleared.length === 0 || isMotionOff()) return Promise.resolve();

    // Lean each cleared tile toward the centre of every run it belongs to.
    const leans = new Map();
    for (const c of cleared) {
      const coord = normalizeCoord(c);
      if (coord) leans.set(coordKey(coord), { x: 0, y: 0 });
    }
    for (const run of runs) {
      const cells = Array.isArray(run?.cells) ? run.cells : [];
      if (cells.length < 3) continue;
      if (run.orientation === 'h') {
        const mid = cells.reduce((sum, c) => sum + c.col, 0) / cells.length;
        for (const c of cells) {
          const lean = leans.get(coordKey(c));
          if (!lean) continue;
          const d = mid - c.col;
          if (d !== 0) lean.x += Math.sign(d) * 0.7;
        }
      } else if (run.orientation === 'v') {
        const mid = cells.reduce((sum, c) => sum + c.row, 0) / cells.length;
        for (const c of cells) {
          const lean = leans.get(coordKey(c));
          if (!lean) continue;
          const d = mid - c.row;
          if (d !== 0) lean.y += Math.sign(d) * 0.7;
        }
      }
    }

    let maxDelay = 0;
    cleared.forEach((c, index) => {
      const coord = normalizeCoord(c);
      if (!coord) return;
      const el = this.getTileAt(coord);
      if (!el) return;
      const lean = leans.get(coordKey(coord)) || { x: 0, y: 0 };
      const delay = index * stagger;
      maxDelay = Math.max(maxDelay, delay);
      el.style.setProperty('--lean-x', String(Math.max(-1, Math.min(1, Number(lean.x.toFixed(2))))));
      el.style.setProperty('--lean-y', String(Math.max(-1, Math.min(1, Number(lean.y.toFixed(2))))));
      el.style.setProperty('--stagger', `${delay}ms`);
      el.classList.add('is-matched');
    });

    this._spawnMatchEffects(match, cleared, runs);
    return wait(duration + maxDelay + 40).then(() => undefined);
  }

  /** Remove any in-flight generated VFX / merged-pose overlays. */
  _clearEffects() {
    for (const timer of this._fxTimers) clearTimeout(timer);
    this._fxTimers.clear();
    if (this.fxLayer) this.fxLayer.replaceChildren();
  }

  /**
   * Spawn a generated transparent sticker at a board coordinate and animate
   * it with WAAPI (transform + opacity only). Coordinates are board cells.
   * @param {string} src
   * @param {{row: number, col: number}} coord
   * @param {object} [opts]
   */
  _spawnFx(src, coord, {
    sizeTiles = 1.2,
    delay = 0,
    duration = 380,
    dxTiles = 0,
    dyTiles = 0,
    startScale = 0.35,
    midScale = 1.08,
    endScale = 1.22,
    startRot = -8,
    midRot = 6,
    endRot = 14,
    midOffset = 0.34,
  } = {}) {
    if (!this.fxLayer || isMotionOff() || typeof document === 'undefined') return;
    const row = Number(coord?.row);
    const col = Number(coord?.col);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return;
    const img = document.createElement('img');
    img.className = 'fx';
    img.src = src;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.style.left = `${((col + 0.5) / this.cols) * 100}%`;
    img.style.top = `${((row + 0.5) / this.rows) * 100}%`;
    img.style.width = `${(sizeTiles / this.cols) * 100}%`;
    this.fxLayer.appendChild(img);

    const unit = (this.fxLayer.clientWidth || 320) / this.cols;
    const dx = dxTiles * unit;
    const dy = dyTiles * unit;
    const base = 'translate(-50%, -50%)';
    const keyframes = [
      { opacity: 0, transform: `${base} translate(0px, 0px) scale(${startScale}) rotate(${startRot}deg)` },
      {
        opacity: 1,
        offset: midOffset,
        transform: `${base} translate(${dx * 0.55}px, ${dy * 0.55}px) scale(${midScale}) rotate(${midRot}deg)`,
      },
      {
        opacity: 0,
        transform: `${base} translate(${dx}px, ${dy}px) scale(${endScale}) rotate(${endRot}deg)`,
      },
    ];
    if (typeof img.animate !== 'function') {
      const timer = setTimeout(() => {
        img.remove();
        this._fxTimers.delete(timer);
      }, Math.max(0, delay) + Math.max(0, duration));
      this._fxTimers.add(timer);
      return;
    }
    let anim;
    try {
      anim = img.animate(keyframes, {
        duration: Math.max(1, duration),
        delay: Math.max(0, delay),
        easing: 'cubic-bezier(0.2, 0.8, 0.25, 1)',
        fill: 'both',
      });
    } catch {
      img.remove();
      return;
    }
    const remove = () => img.remove();
    anim.finished.then(remove, remove);
  }

  /** Additive generated art for one match: burst, merged pose, sparkles/confetti. */
  _spawnMatchEffects(match, cleared, runs) {
    if (!this.fxLayer || isMotionOff() || cleared.length === 0) return;
    const cascade = Math.max(1, Number(match?.cascade) || 1);

    // One impact burst per matched run, centred on the run.
    for (const [runIndex, run] of (runs || []).slice(0, 6).entries()) {
      const cells = Array.isArray(run?.cells) ? run.cells : [];
      if (cells.length === 0) continue;
      const center = cells.reduce(
        (acc, c) => ({ row: acc.row + c.row / cells.length, col: acc.col + c.col / cells.length }),
        { row: 0, col: 0 },
      );
      const burstName = run.orientation === 'v' ? 'zap' : 'burst';
      this._spawnFx(`art/vfx/${burstName}.png`, center, {
        sizeTiles: 2.15,
        delay: 55 + runIndex * 25,
        duration: 400,
        startRot: runIndex % 2 === 0 ? -12 : 12,
        endRot: runIndex % 2 === 0 ? 22 : -22,
        endScale: 1.35,
      });
    }

    // Extra cascade celebration: confetti and a little rainbow pop.
    if (cascade >= 2) {
      const center = cleared.reduce(
        (acc, c) => ({ row: acc.row + c.row / cleared.length, col: acc.col + c.col / cleared.length }),
        { row: 0, col: 0 },
      );
      this._spawnFx('art/vfx/confetti.png', center, {
        sizeTiles: 2.5,
        delay: 95,
        duration: 470,
        startScale: 0.4,
        endScale: 1.45,
        startRot: -16,
        endRot: 10,
      });
      this._spawnFx('art/vfx/rainbow.png', { row: center.row - 0.55, col: center.col }, {
        sizeTiles: 1.55,
        delay: 60,
        duration: 440,
        dyTiles: -0.5,
        startScale: 0.45,
        endScale: 1.15,
        startRot: -6,
        endRot: 6,
      });
    } else if (cascade === 1) {
      // Light first-match accent: a single heart or sparkle near the run.
      const first = normalizeCoord(cleared[0]);
      if (first) {
        this._spawnFx('art/vfx/hearts.png', first, {
          sizeTiles: 0.95,
          delay: 150,
          duration: 360,
          dyTiles: -0.55,
          dxTiles: 0.18,
          startScale: 0.35,
          endScale: 0.95,
        });
      }
    }

    // Generated "merged victory" buddy pose hovers briefly on each cleared tile.
    cleared.forEach((cell, index) => {
      const color = tileColor(cell.value);
      const meta =
        color !== null && color >= 0 && color < TILES.length ? TILES[color] : null;
      if (!meta) return;
      this._spawnFx(`art/merged/${meta.key}.png`, cell, {
        sizeTiles: 1.2,
        delay: 70 + index * 10,
        duration: 340,
        dyTiles: -0.2,
        startScale: 0.45,
        midScale: 1.02,
        endScale: 1.18,
        startRot: -5,
        midRot: 2,
        endRot: 5,
        midOffset: 0.42,
      });
    });

    // A few twinkles drift off alternating cleared tiles.
    const maxTwinkles = Math.min(6, cleared.length);
    for (let i = 0; i < maxTwinkles; i++) {
      const cell = cleared[(i * 2 + 1) % cleared.length];
      if (!cell) continue;
      const dir = i % 2 === 0 ? 1 : -1;
      const name = i % 3 === 0 ? 'sparkle' : i % 3 === 1 ? 'stars' : 'twinkles';
      this._spawnFx(`art/vfx/${name}.png`, cell, {
        sizeTiles: 0.9,
        delay: 135 + i * 14,
        duration: 360,
        dxTiles: dir * 0.38,
        dyTiles: -0.48 - (i % 3) * 0.08,
        startScale: 0.3,
        midScale: 0.95,
        endScale: 1.05,
        startRot: -10 * dir,
        endRot: 16 * dir,
      });
    }
  }

  /**
   * Low-level gravity primitive: animate tiles that have ALREADY been synced
   * to their post-gravity positions. Each movement {col, value, fromRow, toRow}
   * makes the tile now at (toRow, col) travel from its old row.
   * @param {Array<{col: number, fromRow: number, toRow: number}>} movements
   * @param {{duration?: number, easing?: string}} [options]
   * @returns {Promise<void>}
   */
  animateFall(movements = [], { duration = ANIMATION_MS.fall, easing = 'cubic-bezier(.3,.7,.3,1)' } = {}) {
    if (isMotionOff()) return Promise.resolve();
    const tasks = [];
    for (const mv of movements || []) {
      if (!mv) continue;
      const el = this.getTileAt(mv.toRow, mv.col);
      if (!el) continue;
      tasks.push(
        animateElement(
          el,
          [{ transform: translateFor(mv.fromRow, mv.col) }, { transform: translateFor(mv.toRow, mv.col) }],
          { duration, easing },
        ),
      );
    }
    return Promise.all(tasks).then(() => undefined);
  }

  /**
   * Low-level refill primitive: animate newly synced tiles listed in `spawns`
   * ({col, row, value}) dropping in from above the top edge of the board.
   * @param {Array<{col: number, row: number}>} spawns
   * @param {{duration?: number, easing?: string}} [options]
   * @returns {Promise<void>}
   */
  animateSpawns(spawns = [], { duration = ANIMATION_MS.spawn, easing = 'cubic-bezier(.25,.85,.35,1.08)' } = {}) {
    if (isMotionOff()) return Promise.resolve();
    const tasks = [];
    for (const sp of spawns || []) {
      if (!sp) continue;
      const el = this.getTileAt(sp.row, sp.col);
      if (!el) continue;
      const from = translateFor(sp.row - this.rows, sp.col);
      const to = translateFor(sp.row, sp.col);
      tasks.push(
        animateElement(el, [{ transform: from, opacity: 0 }, { transform: to, opacity: 1 }], { duration, easing }),
      );
    }
    return Promise.all(tasks).then(() => undefined);
  }

  /**
   * Convenience for a session gravity step: pair the `fall` event and the
   * following `spawn` event. Syncs to spawn.board (they share the same board)
   * and plays existing tiles falling + new tiles dropping together.
   * @param {{movements?: Array, board?: Board}} fall
   * @param {{spawns?: Array, board?: Board}|null} [spawn]
   * @param {{fallDuration?: number, spawnDuration?: number}} [options]
   * @returns {Promise<void>}
   */
  async animateGravity(fall = {}, spawn = null, options = {}) {
    const spawnEvent = spawn || (fall && Array.isArray(fall.spawns) ? fall : {});
    const board = spawnEvent.board ?? fall?.board;
    if (Array.isArray(board)) this.sync(board);
    if (isMotionOff()) return;
    await Promise.all([
      this.animateFall(fall?.movements || [], { duration: options.fallDuration ?? ANIMATION_MS.fall }),
      this.animateSpawns(spawnEvent.spawns || [], { duration: options.spawnDuration ?? ANIMATION_MS.spawn }),
    ]);
  }

  /**
   * Playful reshuffle beat for a dead-board `reshuffle` event: optionally sync
   * to the new board first, then run a staggered wiggle on all tiles.
   * @param {Board|{board: Board}|null} [boardOrEvent] board or reshuffle event
   * @param {{duration?: number, stagger?: number}} [options]
   * @returns {Promise<void>}
   */
  async animateReshuffle(boardOrEvent = null, options = {}) {
    let board = boardOrEvent;
    if (boardOrEvent && !Array.isArray(boardOrEvent) && typeof boardOrEvent === 'object' && Array.isArray(boardOrEvent.board)) {
      board = boardOrEvent.board;
    }
    if (Array.isArray(board)) this.sync(board);
    if (isMotionOff() || this._flat.length === 0) return;

    const duration = options.duration ?? ANIMATION_MS.reshuffle;
    const stagger = options.stagger ?? 14;
    let maxIndex = 0;
    for (const btn of this._flat) {
      const r = Number(btn.dataset.row);
      const c = Number(btn.dataset.col);
      const i = (Number.isFinite(r) ? r : 0) + (Number.isFinite(c) ? c : 0);
      maxIndex = Math.max(maxIndex, i);
      btn.style.setProperty('--shuffle-i', String(i));
      btn.style.setProperty('--shuffle-dir', (i % 2 === 0 ? 1 : -1).toString());
    }
    const runId = (this._reshuffleRun += 1);
    this.root.classList.remove('is-reshuffling');
    void this.root.offsetWidth; // restart the CSS animation once
    this.root.classList.add('is-reshuffling');
    await wait(duration + maxIndex * stagger + 40);
    // A newer render/sync/reshuffle superseded this run: leave its state alone.
    if (this._reshuffleRun !== runId) return;
    this.root.classList.remove('is-reshuffling');
    for (const btn of this._flat) {
      btn.style.removeProperty('--shuffle-i');
      btn.style.removeProperty('--shuffle-dir');
    }
  }

  // ----- internals ---------------------------------------------------------

  _createTile(row, col, value) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tile';
    btn.dataset.row = String(row);
    btn.dataset.col = String(col);
    btn.setAttribute('aria-pressed', 'false');
    btn.draggable = false;
    btn.style.setProperty('--row', String(row));
    btn.style.setProperty('--col', String(col));

    const art = document.createElement('span');
    art.className = 'tile-art';
    art.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.alt = '';
    img.width = 256;
    img.height = 256;
    img.draggable = false;
    img.decoding = 'async';
    art.appendChild(img);

    const special = document.createElement('span');
    special.className = 'tile-special';
    special.setAttribute('aria-hidden', 'true');
    special.hidden = true;

    const spark = document.createElement('span');
    spark.className = 'tile-spark';
    spark.setAttribute('aria-hidden', 'true');

    btn.append(art, special, spark);
    this._applyValue(btn, row, col, value);
    return btn;
  }

  _applyValue(btn, row, col, value) {
    const img = btn.querySelector('img');
    const badge = btn.querySelector('.tile-special');
    const hideBadge = () => {
      if (!badge) return;
      badge.hidden = true;
      if (badge.innerHTML !== '') badge.innerHTML = '';
      delete badge.dataset.kind;
    };

    if (value === null || value === undefined) {
      btn.classList.add('is-empty');
      btn.dataset.value = '';
      delete btn.dataset.special;
      btn.style.removeProperty('--tile-color');
      hideBadge();
      if (img.hasAttribute('src')) img.removeAttribute('src');
      btn.setAttribute('aria-label', `Empty cell, row ${row + 1}, column ${col + 1}`);
      return;
    }

    const kind = specialKind(value);
    if (kind) {
      btn.classList.remove('is-empty');
      btn.dataset.value = String(value);
      btn.dataset.special = kind;
      if (kind === COLOR_BOMB) {
        // Color Bomb is colorless: no buddy sprite, dedicated rainbow candy-ball CSS.
        btn.style.setProperty('--tile-color', '#c7a6f2');
        if (img.hasAttribute('src')) img.removeAttribute('src');
      } else {
        const color = tileColor(value);
        const meta = color !== null && color >= 0 && color < TILES.length ? TILES[color] : null;
        if (meta) {
          if (img.getAttribute('src') !== meta.sprite) img.setAttribute('src', meta.sprite);
          btn.style.setProperty('--tile-color', meta.color);
        }
      }
      if (badge) {
        badge.hidden = false;
        if (badge.dataset.kind !== kind) {
          badge.innerHTML = SPECIAL_BADGE_SVG[kind] || '';
          badge.dataset.kind = kind;
        }
      }
      const effect = specialEffectLabel(kind) || specialName(kind) || 'special candy';
      if (kind === COLOR_BOMB) {
        btn.setAttribute('aria-label', `${effect}, row ${row + 1}, column ${col + 1}`);
      } else {
        const color = tileColor(value);
        const meta = color !== null && color >= 0 && color < TILES.length ? TILES[color] : null;
        btn.setAttribute(
          'aria-label',
          `${meta ? `${meta.name} buddy` : 'Buddy'}, ${effect}, row ${row + 1}, column ${col + 1}`,
        );
      }
      return;
    }

    const meta =
      isSpecial(value) || !Number.isInteger(value) || value < 0 || value >= TILES.length
        ? null
        : TILES[value];
    if (!meta) {
      btn.classList.add('is-empty');
      btn.dataset.value = '';
      delete btn.dataset.special;
      btn.style.removeProperty('--tile-color');
      hideBadge();
      if (img.hasAttribute('src')) img.removeAttribute('src');
      btn.setAttribute('aria-label', `Empty cell, row ${row + 1}, column ${col + 1}`);
      return;
    }
    btn.classList.remove('is-empty');
    delete btn.dataset.special;
    btn.style.setProperty('--tile-color', meta.color);
    hideBadge();
    btn.dataset.value = String(value);
    if (img.getAttribute('src') !== meta.sprite) img.setAttribute('src', meta.sprite);
    btn.setAttribute('aria-label', `${meta.name} buddy, row ${row + 1}, column ${col + 1}`);
  }

  _cancelAnimations(btn) {
    if (!btn || typeof btn.getAnimations !== 'function') return;
    let anims = [];
    try {
      anims = btn.getAnimations({ subtree: true });
    } catch {
      try {
        anims = btn.getAnimations();
      } catch {
        anims = [];
      }
    }
    for (const anim of anims) {
      try {
        anim.cancel();
      } catch {
        /* ignore */
      }
    }
  }

  _resetTileState(btn) {
    this._cancelAnimations(btn);
    btn.classList.remove('is-selected', 'is-matched', 'is-invalid', 'is-spawning', 'is-falling');
    btn.setAttribute('aria-pressed', 'false');
    for (const prop of ['--stagger', '--lean-x', '--lean-y', '--shuffle-i', '--shuffle-dir']) {
      btn.style.removeProperty(prop);
    }
  }
}

// ---------------------------------------------------------------------------
// Auto-init static chrome once the DOM is ready.
// ---------------------------------------------------------------------------
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initUI(), { once: true });
  } else {
    initUI();
  }
}
