// Deterministic random number helpers for Teste Crush.
// Pure ES module, no DOM, no dependencies.
//
// The engine never calls Math.random directly unless the caller omits an RNG;
// every public function accepts a seeded RNG (see mulberry32) so boards,
// refills and shuffles are fully reproducible from a numeric seed.

/**
 * Normalize a seed of almost any shape to an unsigned 32-bit integer.
 * Numbers are truncated with `>>> 0`; numeric strings are parsed; other
 * strings are hashed (FNV-1a); anything else becomes 0.
 * @param {number|string|bigint|undefined|null} seed
 * @returns {number} uint32
 */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  if (typeof seed === 'bigint') return Number(seed & 0xffffffffn) >>> 0;
  if (typeof seed === 'string') {
    const trimmed = seed.trim();
    if (trimmed !== '') {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n >>> 0;
    }
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  return 0;
}

/**
 * Mulberry32 seeded PRNG. Fast, tiny, deterministic across JS engines.
 * @param {number|string} seed
 * @returns {() => number} function returning floats in [0, 1)
 */
export function mulberry32(seed) {
  let state = normalizeSeed(seed);
  return function rng() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Uniform integer in [0, maxExclusive).
 * @param {() => number} rng
 * @param {number} maxExclusive
 * @returns {number}
 */
export function randomInt(rng, maxExclusive) {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError(`randomInt: maxExclusive must be a positive integer, got ${maxExclusive}`);
  }
  const n = Math.floor(rng() * maxExclusive);
  return n < maxExclusive ? n : maxExclusive - 1; // guard against an RNG returning exactly 1
}

/**
 * Pick one element uniformly from a non-empty array-like.
 * @param {() => number} rng
 * @param {ArrayLike<T>} items
 * @returns {T}
 * @template T
 */
export function randomChoice(rng, items) {
  if (!items || items.length === 0) {
    throw new RangeError('randomChoice: items must be a non-empty array-like');
  }
  return items[randomInt(rng, items.length)];
}

/**
 * Fisher-Yates shuffle returning a NEW array (input is not mutated).
 * @param {() => number} rng
 * @param {T[]} items
 * @returns {T[]}
 * @template T
 */
export function shuffleArray(rng, items) {
  const out = Array.from(items);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Accept either an RNG function, an options object `{ rng }`, or undefined
 * (which falls back to Math.random) and return a callable RNG.
 * @param {(() => number)|{rng?: () => number}|undefined|null} source
 * @param {(() => number)} [fallback]
 * @returns {() => number}
 */
export function resolveRng(source, fallback = Math.random) {
  if (typeof source === 'function') return source;
  if (source === undefined || source === null) return fallback;
  if (typeof source === 'object') {
    if (typeof source.rng === 'function') return source.rng;
    if (source.rng === undefined || source.rng === null) return fallback;
  }
  throw new TypeError('resolveRng: expected an RNG function or an options object with { rng }');
}
