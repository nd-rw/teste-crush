// Teste Crush special-candy encoding helpers — PURE data + functions, no DOM.
//
// Plain tiles stay integers 0..5 (so every existing board/fixture/creator keeps
// working). Special tiles are encoded as integers too:
//
//   value = SPECIAL_BASE + kindIndex * SPECIAL_STRIDE + color
//
// where kindIndex is the index in SPECIAL_KINDS (0..8) and color is 0..5.
// Color Bomb is colorless and is always encoded with color slot 0 (the other
// color slots for that kind are invalid / never produced).
//
// Kinds:
//   stripedRow   horizontal stripes → clears its row
//   stripedCol   vertical stripes   → clears its column
//   wrapped      bursts 3×3 now, then 3×3 again after gravity/refill
//   fish         clears up to 3 random other tiles
//   colorBomb    colorless: clears a color (swap) / most common color (tap/blast)
//   coconutWheel rolls up to 3 tiles, turning them into stripes and detonating
//   coloring     converts a target color into its own color
//   mystery      reveals a random special from the Mystery pool when cleared/tapped
//   lucky        reveals a random special from the Lucky pool when cleared/tapped
//
// Mystery / Lucky are not action specials: they only swap via a normal color
// match or with a Color Bomb.

/** First special tile code (6 and 7 are intentionally unused gaps). */
export const SPECIAL_BASE = 8;
/** Number of colors per special kind. */
export const SPECIAL_STRIDE = 6;
/** Number of plain buddy colors. */
export const COLOR_COUNT = 6;

export const STRIPED_ROW = 'stripedRow';
export const STRIPED_COL = 'stripedCol';
export const WRAPPED = 'wrapped';
export const FISH = 'fish';
export const COLOR_BOMB = 'colorBomb';
export const COCONUT_WHEEL = 'coconutWheel';
export const COLORING = 'coloring';
export const MYSTERY = 'mystery';
export const LUCKY = 'lucky';

/** Special kinds in encoding order (kindIndex = index in this frozen array). */
export const SPECIAL_KINDS = Object.freeze([
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COLOR_BOMB,
  COCONUT_WHEEL,
  COLORING,
  MYSTERY,
  LUCKY,
]);

/** Kind name -> short constant map (handy for callers/tests). */
export const SPECIAL_KIND = Object.freeze({
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COLOR_BOMB,
  COCONUT_WHEEL,
  COLORING,
  MYSTERY,
  LUCKY,
});

const KIND_INDEX = new Map(SPECIAL_KINDS.map((kind, index) => [kind, index]));

/** Kinds that activate immediately when cleared (or tapped). */
export const ACTION_KINDS = Object.freeze([
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COLOR_BOMB,
  COCONUT_WHEEL,
  COLORING,
]);

const ACTION_KIND_SET = new Set(ACTION_KINDS);

/** Kinds that are revealed (never activated) when cleared or tapped. */
export const REVEAL_KINDS = Object.freeze([MYSTERY, LUCKY]);
const REVEAL_KIND_SET = new Set(REVEAL_KINDS);

/** Reveal pool for Mystery Candy (colored kinds use the Mystery tile's color). */
export const MYSTERY_REVEAL_POOL = Object.freeze([
  STRIPED_ROW,
  STRIPED_COL,
  WRAPPED,
  FISH,
  COCONUT_WHEEL,
  COLORING,
  COLOR_BOMB,
]);

/** Reveal pool for Lucky Candy (higher-tier specials only). */
export const LUCKY_REVEAL_POOL = Object.freeze([COLOR_BOMB, COCONUT_WHEEL, COLORING]);

/** Friendly display names for each special kind. */
const SPECIAL_NAMES = Object.freeze({
  [STRIPED_ROW]: 'Striped Row Candy',
  [STRIPED_COL]: 'Striped Column Candy',
  [WRAPPED]: 'Wrapped Candy',
  [FISH]: 'Fish Candy',
  [COLOR_BOMB]: 'Color Bomb',
  [COCONUT_WHEEL]: 'Coconut Wheel',
  [COLORING]: 'Coloring Candy',
  [MYSTERY]: 'Mystery Candy',
  [LUCKY]: 'Lucky Candy',
});

/** Concise effect descriptions for accessible labels / docs. */
const SPECIAL_EFFECTS = Object.freeze({
  [STRIPED_ROW]: 'striped candy that clears the row',
  [STRIPED_COL]: 'striped candy that clears the column',
  [WRAPPED]: 'wrapped candy that bursts twice',
  [FISH]: 'fish candy that clears three buddies',
  [COLOR_BOMB]: 'Color Bomb, swap to clear a color or tap to clear the most common color',
  [COCONUT_WHEEL]: 'coconut wheel that rolls three buddies into striped candies',
  [COLORING]: 'coloring candy that changes a color',
  [MYSTERY]: 'Mystery Candy, tap to reveal a surprise special',
  [LUCKY]: 'Lucky Candy, tap to reveal a powerful special',
});

/** Decode a tile code into { kind, color, kindIndex } or null for non-specials. */
function decodeSpecial(value) {
  if (!Number.isInteger(value) || value < SPECIAL_BASE) return null;
  const rel = value - SPECIAL_BASE;
  const kindIndex = Math.floor(rel / SPECIAL_STRIDE);
  const color = rel % SPECIAL_STRIDE;
  if (kindIndex < 0 || kindIndex >= SPECIAL_KINDS.length) return null;
  const kind = SPECIAL_KINDS[kindIndex];
  // Color Bomb is colorless: only the canonical color slot 0 is valid.
  if (kind === COLOR_BOMB && color !== 0) return null;
  return { kind, color, kindIndex };
}

/**
 * True for a valid encoded special tile integer. Plain 0..5, null, holes and
 * invalid integers all return false.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSpecial(value) {
  return decodeSpecial(value) !== null;
}

/**
 * Special kind string for an encoded special, or null for plain/invalid values.
 * @param {unknown} value
 * @returns {string|null}
 */
export function specialKind(value) {
  const decoded = decodeSpecial(value);
  return decoded ? decoded.kind : null;
}

/**
 * Match color (0..5) of a tile: plain tiles return their own value; colored
 * specials return their encoded color; Color Bomb returns -1 (never joins a
 * color run); null/invalid returns null.
 * @param {unknown} value
 * @returns {number|null}
 */
export function tileColor(value) {
  if (Number.isInteger(value) && value >= 0 && value < COLOR_COUNT) return value;
  const decoded = decodeSpecial(value);
  if (!decoded) return null;
  if (decoded.kind === COLOR_BOMB) return -1;
  return decoded.color;
}

/**
 * Encode a special kind + color into its integer tile code.
 * Color Bomb ignores the color argument and always encodes as its canonical
 * colorless slot. Throws RangeError for unknown kinds / bad colors.
 * @param {string} kind
 * @param {number} [color=0]
 * @returns {number}
 */
export function encodeSpecial(kind, color = 0) {
  const kindIndex = KIND_INDEX.get(kind);
  if (kindIndex === undefined) {
    throw new RangeError(`encodeSpecial: unknown special kind "${String(kind)}"`);
  }
  if (kind === COLOR_BOMB) {
    return SPECIAL_BASE + kindIndex * SPECIAL_STRIDE;
  }
  if (!Number.isInteger(color) || color < 0 || color >= COLOR_COUNT) {
    throw new RangeError(
      `encodeSpecial: color must be an integer in 0..${COLOR_COUNT - 1}, got ${String(color)}`,
    );
  }
  return SPECIAL_BASE + kindIndex * SPECIAL_STRIDE + color;
}

/**
 * Friendly display name for a special kind (null when unknown).
 * @param {string} kind
 * @returns {string|null}
 */
export function specialName(kind) {
  return Object.prototype.hasOwnProperty.call(SPECIAL_NAMES, kind) ? SPECIAL_NAMES[kind] : null;
}

/**
 * Accessible effect phrase for a special kind (null when unknown).
 * @param {string} kind
 * @returns {string|null}
 */
export function specialEffectLabel(kind) {
  return Object.prototype.hasOwnProperty.call(SPECIAL_EFFECTS, kind) ? SPECIAL_EFFECTS[kind] : null;
}

/**
 * True when `value` (an encoded special tile) or `kind` (a kind string) is an
 * action special — stripedRow, stripedCol, wrapped, fish, colorBomb,
 * coconutWheel or coloring. Mystery/Lucky are NOT action specials.
 * @param {number|string} valueOrKind
 * @returns {boolean}
 */
export function isActionSpecial(valueOrKind) {
  const kind = typeof valueOrKind === 'string' ? valueOrKind : specialKind(valueOrKind);
  return kind !== null && ACTION_KIND_SET.has(kind);
}

/**
 * True when `value` (encoded special) or `kind` (kind string) is a reveal
 * special: Mystery or Lucky Candy.
 * @param {number|string} valueOrKind
 * @returns {boolean}
 */
export function isRevealSpecial(valueOrKind) {
  const kind = typeof valueOrKind === 'string' ? valueOrKind : specialKind(valueOrKind);
  return kind !== null && REVEAL_KIND_SET.has(kind);
}

/** True for an encoded Color Bomb tile. */
export function isColorBomb(value) {
  return specialKind(value) === COLOR_BOMB;
}
