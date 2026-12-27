# Teste Crush — Agent Handoff / Context

Last updated: 2026-12-27. This file is the quickest way for a future agent to pick up the project without re-reading the whole conversation.

## 1. What this is

- **Game:** *Teste Crush!* — a G-rated, endless, touch-first match-3 web game starring six pastel egg buddies.
- **Stack:** plain HTML, CSS, and JavaScript ES modules in the browser. **No build step and no runtime dependencies.** Node 20 is used only for tests; Python stdlib serves local files.
- **Tone:** cute biology-class cartoon, never crude/sexual. Six buddies, same egg shape, one small accessory each.
- **Live build:** **https://nd-rw.github.io/teste-crush/**
- **GitHub repo (full source + deploy):** **https://github.com/nd-rw/teste-crush**
  - `main` = full source, tests, tools, preview, audio takes and docs (this local repo's `origin`).
  - `gh-pages` = clean runtime-only deployed build served at **https://nd-rw.github.io/teste-crush/**.
  - There is also an older private backup repo `nd-rw/teste-crush-source` from the initial push; it can be deleted once no longer wanted.
- **Current local commit:** `6d09fb1` "feat: special candies, direct activation and Mystery/Lucky gifts" (source `main` pushed); deployed runtime on `gh-pages` is `3f5b373` "Deploy special candies + transparent pug WebP + 4-combo trigger" (build succeeded, live verified — see §10).
- **Latest tests:** **178 unit tests** (`node --test "tests/*.test.mjs"`) and **108 Playwright e2e tests** (18 tests × 6 viewport projects) are green.

## 2. User preferences / working rules

- The user tracks macro progress in `progress.html` / `progress.json` (auto-refreshing dashboard; not part of the deployed game).
- **DeepSeek V4.1 Flash 1214** (`opencode-go/deepseek-v4.1-flash`) is the agreed **implementation lead/subagent**; lead agent coordinates, verifies, and reviews. Agent configs: `.opencode/agents/lead.md`, `.opencode/agents/worker.md`, `opencode.jsonc`.
- **Existing sprites and logo are approved and should not be refactored or regenerated.** New art should be additive. `AGENTS.md` has the art rules (base refs, cast, chroma green, approval before image generation).
- Do not add scope beyond what is asked; the user prefers shipping, testing, and deploying cleanly.
- The user asked for a **match-4+ pug pop-up** feature and the clean **“teste crush!” Cartesia Helpful Woman** title voice. Both are live on GitHub Pages. The pug pop-up uses the user-supplied animation converted to a transparent animated WebP, `art/pug-pooping.webp` (640×360, 30 frames, 10fps = 3.0s loop, ~443KB, RGBA alpha, ground shadow replaced by CSS `drop-shadow`) centered at ~40vw; the original `art/pug-pooping.gif` stays in the repo only as the source archive (not referenced at runtime / not deployed). The earlier hand-coded SVG + WOOF bubbles were removed. All section-#1 special candies (Striped row/col, Wrapped, Color Bomb, Fish, Mystery, Lucky, Coconut Wheel, Coloring) + direct tap activation + Mystery/Lucky gift cadence are live as of `gh-pages` `3f5b373`.
- **Bloodshot / WSL side quest:** The user wants to install Bloodshot by Anomaly (OpenCode team). See §10; the installed binary does not run on Ubuntu 22.04 and WSL upgrade/Bloodshot setup is pending.

## 3. Commands

```bash
# from /home/andrew/dev/teste-crush
npm install                  # devDependency: @playwright/test only
npm run start                # python3 tools/serve.py --bind 0.0.0.0 --port 4173
npm run test:unit            # 178 node:test checks
npm run test:e2e             # 108 Playwright checks (18 tests × 6 viewport projects, ≈2-3 min)
npm test                     # unit + e2e
npx playwright install webkit chromium              # fresh machine
sudo npx playwright install-deps webkit chromium    # fresh Linux machine
```

- **Local game:** `http://127.0.0.1:4173/`
- **Local preview gallery:** `http://127.0.0.1:4173/preview/index.html`
- **Art gallery (old):** `http://127.0.0.1:4173/art.html`
- **Voice auditions:** `http://127.0.0.1:4173/audio/takes/index.html`

### E2E host workaround (important)

- `tools/run-e2e.mjs` invokes Playwright from the repo root with `e2e/playwright.config.mjs`.
- On this WSL host WebKit is missing system libraries. `/tmp/opencode/pw-deps/root` contains locally extracted libs; `tools/run-e2e.mjs` auto-adds `LD_LIBRARY_PATH` and `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` if that directory exists. **It may disappear after a reboot** — recreate via `npx playwright install-deps webkit chromium` with sudo if available, or re-extract fallback packages.
- `e2e/playwright.config.mjs` runs WebKit projects with `headless: false` because headless WebKit fails EGL on this host; Chromium `desktop-smoke` stays headless. `isMobile: false` is intentional so live viewport resize reflows in Linux WebKit; `hasTouch` remains true. Do not change without retesting live resize.
- **Linux WebKit audio crash:** GStreamer lacks `autoaudiosink`; real audio loading/playback crashes WebKit. `e2e/helpers.mjs` `installTestAudioShim()` replaces `window.Audio` with a DOM-span event shim in WebKit tests only. Chromium desktop-smoke still uses real `HTMLAudioElement`. `beforeEach` in all three specs installs it.

## 4. Game behavior

- 8×8 board, 6 buddy types (`0..5`), seeded RNG (`mulberry32`), endless: no move limit, no win condition.
- Tap a tile then an adjacent tile, or drag/swipe to swap. Only swaps creating a 3+ run are legal; invalid swaps bounce back and consume nothing.
- **Scoring:** 30 per unique cleared cell at cascade 1; 3-run = 90; 4-run = 140; 5-run = 190; each extra tile adds 30 base + 20 run bonus; cascade multiplier ×N. Intersections de-dupe base cells but preserve per-run bonuses.
- Matches clear → gravity → refill → cascades. Dead boards auto-reshuffle with message.
- Best score persisted in `localStorage` under `teste-crush.best`; malformed/throwing storage tolerated.
- Controls: Pause, Restart, How to play; How dialog shows six-buddy legend; pause/restart invalidate stale async move resolution via a generation token.
- **Animations:** DOM tiles positioned by CSS `--row`/`--col` transforms; WAAPI/CSS only for swap/revert/high-five/fall/spawn/reshuffle; no continuous rAF. Durations: swap 150ms, revert 240ms, highFive 420ms, fall 230ms, spawn 260ms, reshuffle 420ms.
- **Generated VFX/merged poses:** `playHighFive()` spawns generated VFX stickers and merged buddy overlays in `#fx-layer` inside `.board-frame`; hidden in `motion=off`.
- **Match 4+ pug:** if any `match` event run has `length >= 4`, `showPug()` displays `#pug-overlay` with `art/pug-pooping.webp` (transparent animated WebP, 640×360, 30 frames, 10fps = 3.0s infinite loop, ~443KB RGBA; built from the user-supplied GIF with macOS Vision foreground masks + a poop-crop merge pass + checkerboard edge un-mixing; baked ground shadow removed and replaced by a CSS `filter: drop-shadow(0 10px 14px rgba(90, 45, 75, 0.28))` on `.pug-art`) centered via CSS grid at `width: min(40vw, 71vh, 640px)`, 16:9 aspect. No WOOF bubbles and no extra pop/bounce keyframes — the WebP animates itself. It shows for **3200ms**, then auto-hides; it does not block input, and Restart hides it. `showPug`/`hidePug`/`isPugVisible` live in `js/ui.js`; overlay markup is in `index.html`. Deterministic e2e fixture: **seed 47**, swap `(0,1) ↔ (1,1)` creates a horizontal run of 4 (score 140); the pug e2e test also asserts the loaded image's top-left pixel alpha is `0` (transparency guard).
- **4-combo test trigger:** `?combo4=1` reveals the fixed top-right `#combo4-button.combo4-test` (“Test 4-combo”) pill during play. Clicking it calls `triggerComboFour('combo4')`: it finds the first legal swap on the current board that creates a 4+ run (`validMoves` + probe `swapCells`/`findMatches` on a cloned board) and plays it through the normal `attemptSwap` path (real scoring/cascades/pug pop-up, `lastMove.source === 'combo4'`). If no 4+ run move exists it just previews `showPug()` without changing board or score. In-game keyboard `4` or `P` (no Ctrl/Meta/Alt, not auto-repeat) triggers the same helper with source `'key'`, even without the URL param. Acts only in game when not busy/paused/dialog-open; the button stays `hidden` without `?combo4=1`.
- **Title voice:** `audio/title-voice.mp3` is 0.757s, mono 44.1kHz MP3, Cartesia `sonic-3` voice `helpful woman`, plain text `teste crush!`, no dragged-out word, leading/trailing silence trimmed + loudness normalized with FFmpeg. Played once per page load on the first pointer/keyboard gesture while on the title screen, created lazily in `js/audio.js` (`new Audio()` only on gesture) to avoid slowing page load / crashing WebKit tests. Title footnote and How-to-play note say AI-generated voice. Title screen has no other sound; pug is visual-only (no bark audio yet).
- **Special candies (section #1, endless-mode scope — no blockers/jelly/orders/goals/boosters and no special+special combo table):**
  - Encoding lives in `js/specials.js`: plain tiles stay `0..5`; specials are integers `8 + kindIndex*6 + color` (kind order: `stripedRow`, `stripedCol`, `wrapped`, `fish`, `colorBomb` [canonical colorless code 32], `coconutWheel`, `coloring`, `mystery`, `lucky`; codes 6, 7 and Color Bomb color slots 33..37 are invalid). Helpers: `isSpecial`, `specialKind`, `tileColor` (0..5, -1 for Color Bomb, null for holes), `encodeSpecial`, `specialName`, `specialEffectLabel`, `isActionSpecial`, `isRevealSpecial`, `isColorBomb`, pool/kind constants. Session fixture validation accepts plain or valid special codes.
  - **Color-aware matching:** engine `findMatches`/`matchedCells`/`hasMatchAt`/`canSwap` compare `tileColor`; colored specials join normal color runs; Color Bomb never matches and acts as a color gap. `findSquares(board)` returns deterministic row-major 2×2 same-color blocks (`orientation:'square', length:4, color, cells` row-major). `canSwap` is legal when a swap creates a 3+ color run OR either tile is a Color Bomb (Color Bomb + Color Bomb allowed even though encoded values are equal); Mystery/Lucky are not action specials and only swap via a match or a Color Bomb. `applyGravity` preserves special codes and refills plain 0..5 with the same RNG call order; `shuffleBoard` shuffles the existing multiset (including specials) and checks no runs/squares + a legal move.
  - **Creation from match shapes (each cascade step):** matched-cells + square-cells are grouped into orthogonal same-color connected components; each creates at most one special by priority: straight run ≥6 → Coloring; intersecting h+v runs with union ≥5 (L/T) → Wrapped; straight 5 → Color Bomb; straight 4 → Striped (h4 → `stripedCol` clears column, v4 → `stripedRow` clears row); 2×2 square → Fish; else none. Pivot preference: a swapped cell in the component that isn't Mystery/Lucky, else L/T intersection, else middle cell of the triggering straight run `cells[floor((len-1)/2)]`, else square top-left, else first non-reveal component cell. Pivot source is consumed (in `cleared`) and replaced by the created special after the step. Creation also runs on cascade steps after the first.
  - **Activation:** action specials activate when in the cleared set (matched, square, blasted, or direct tap) and chain via deterministic row-major rounds (each cell at most once per step): `stripedRow`/`stripedCol` clear the full row/column; `wrapped` clears 3×3 now and schedules a second 3×3 blast at the same coordinates in the next cascade iteration after gravity/refill (multiple pending blasts union); `fish` clears up to 3 random other tiles via session RNG excluding already-cleared cells; `colorBomb` swapped with a colored tile clears all tiles of that color + bomb (chains specials), swapped with another bomb clears the whole board, tap/blast clears the most common color (tie lowest index) + bomb; `coconutWheel` rolls up to 3 tiles in its direction converting them to perpendicular stripes and detonating them immediately (swapped → swap-axis direction away from origin; matched → first run axis positive; tap/blast → horizontal right; stops at edge; Color Bomb on the ray is cleared rather than converted); `coloring` converts every tile of target color to its own color preserving special kinds / recoloring Mystery/Lucky / leaving Color Bomb untouched (tap/blast target = most common different color, tie lowest; swapped with colored tile target = partner color), converted candies are not cleared by coloring itself and resolve as normal runs on the next cascade iteration; `mystery`/`lucky` when cleared or tapped are consumed and replaced at their cell by a random special from their pool (`mystery`: stripedRow, stripedCol, wrapped, fish, coconutWheel, coloring, colorBomb; `lucky`: colorBomb, coconutWheel, coloring; colored reveals keep the Mystery/Lucky tile color) and do NOT activate in the same step. Mystery/Lucky are avoided as creation pivots when another pivot cell exists.
  - **Direct activation:** `tryActivate(session, coord)` in `js/session.js`. Invalid (plain/out-of-bounds) → `{ ok:false, events: [] }` with no state change. Valid → `stats.moves += 1`, emits `activate{coord,value,kind,board}` then resolves the effect as cascade 1 with the normal match/fall/spawn/cascade-end/[reshuffle]/[gift]/score pipeline. Mystery/Lucky direct tap resolves as `activate`, one match step with `runs: []`, `cleared: [source]`, `revealed: [...]`, `gained: 30`, then empty `fall` movements / `spawn` spawns (revealed special survives, board stays full), cascade-end, optional reshuffle/gift, score. UI: `js/main.js` `handleTap` activates ANY special tile immediately on tap/click/keyboard (never selects it); swipe/drag still uses `attemptSwap` (so Color Bomb swaps and match-producing special swaps work); `attemptActivate(coord, source)` mirrors `attemptSwap`'s locking/generation/lastMove handling (activation `lastMove` has `a = coord`, `b = null`, `source = 'tap'|'keyboard'`).
  - **Gift cadence:** after a valid move's cascades and optional reshuffle, before the final `score` event: `stats.moves % 12 === 0` places a Lucky Candy; else `stats.moves % 5 === 0` places a Mystery Candy. Placement scans plain tiles row-major starting at `(moves * 7) % plainCount` (no main session RNG consumption), probes a clone so the board still has `findMatches === []`, `findSquares === []` and `hasValidMove === true`; emits `{ type:'gift', kind:'mystery'|'lucky', row, col, value, board }` (skipped silently if no plain/safe cell).
  - **Scoring:** per cascade step `gained = (uniqueConsumedCells * 30 + sum over runs (len-3)*20) * cascade` where `uniqueConsumedCells = cleared.length` (matches, squares, blasts, activated special, revealed/pivot sources; de-duped). Equals `scoreRuns` on plain boards; plain 4-run = 140; 2×2 Fish = 120; special blasts = 30/cell × cascade. `scoreRuns` itself is unchanged.
  - **Event contract (`match`):** `{ type:'match', cascade, runs, squares, cleared, created, revealed, activated, conversions, gained, score, board }` (runs/squares are exactly `findMatches`/`findSquares` on the pre-clear board; `cleared` is row-major unique `{row,col,value}` for every consumed tile; `created`/`activated` entries `{row,col,value,kind}`; `revealed` `{row,col,value,kind,from}`; `conversions` `{row,col,from,to}`; post-step `board` is null at cleared cells except cells in `created`/`revealed`). Cascades repeat while runs, squares or pending wrapped blasts exist; a wrapped second blast is its own cascade step with `runs: []`.
  - **UI badges (no new assets / no image generation):** `js/ui.js` BoardView keeps `data-row/col/value` (encoded integer), adds `data-special="<kind>"` for special tiles (removed for plain), keeps the base buddy sprite via `tileColor` for colored specials and shows an inline-SVG `.tile-special` badge; Color Bomb has no sprite and uses a dedicated CSS conic-gradient candy ball with highlight + SVG sparkle; Striped candies also get a subtle white stripe overlay. `aria-label`s describe the special effect (e.g. “Coral buddy, striped candy that clears the column…” / “Color Bomb, swap to clear a color…”). Badges are static with reduced motion. How-to-play dialog lists the match shapes, tap-to-activate, Color Bomb swap and Mystery/Lucky gifts.

## 5. URL / debug contract

- `?seed=42` — deterministic RNG seed (restarts reuse fixed seed).
- `?motion=off` — instant mode (also obeys `prefers-reduced-motion`).
- `?debug=1` — installs frozen read-only `window.__teste` with `getState()` / `snapshot()` and getters: `screen, seed, configuredSeed, fixture, board, stats, legalMoves, cascade, busy, paused, dialogOpen, generation, moveId, eventSeq, lastEvent, lastMove, assetsReady, voice, pugVisible`.
- `?combo4=1` — reveals `#combo4-button` (see §4); gameplay-only test helper, adds no debug state.
- Debug fixtures (only with `debug=1`): `?fixture=dead` starts from a dead board (auto-reshuffles), `?board=00112233,...` eight comma/semicolon/slash rows of 8 digits (0..5; still digit-only, so e2e crafts a 5-run to make a Color Bomb in play), must be match-free. No debug hook without `debug=1`.
- Session event contract is documented in `js/session.js`: valid swap → `swap`, per cascade `match` (extended fields) → `fall` → `spawn`, then `cascade-end`, optional `reshuffle`, optional `gift`, `score`. Invalid swap → single `revert`. Direct activation → `activate` then the same cascade pipeline; invalid → `{ ok:false, events: [] }`. `window.__teste.lastMove` has `b: null` for activations and `source` `'tap'|'keyboard'` for direct activation, `'tap'|'swipe'|'keyboard'` for swaps, `'combo4'|'key'` for the 4-combo helper.

## 6. Architecture / files

```text
index.html              game UI (title, board, HUD, dialogs, pug overlay, audio elements)
css/style.css           all layout, tokens, responsive rules, keyframes
js/rng.js               mulberry32 + random helpers
js/specials.js          special tile encoding + pure helpers (isSpecial/specialKind/tileColor/
                        encodeSpecial/specialName/isActionSpecial/kinds/pools)
js/engine.js            pure board logic (createBoard/findMatches/findSquares/matchedCells/
                        areAdjacent/swapCells/canSwap/validMoves/hasValidMove/clearCells/
                        applyGravity/shuffleBoard/scoreRuns); color-aware matching via tileColor
js/session.js           pure endless session (createSession/trySwap/tryActivate/ensurePlayable/
                        loadBest/saveBest); special creation, activation/chains, wrapped pending
                        blasts, reveals, gift cadence and extended event contract
js/tiles.js             six TILES metadata + sprite paths
js/ui.js                DOM chrome/HUD/dialogs/toasts/BoardView animations/effects + pug API
js/audio.js             lazy title voice playback (first gesture); getTitleVoiceState
js/main.js              boot, preload, input (Pointer Events + keyboard), event sequencing,
                        pause/restart race handling, debug hook window.__teste
tests/                  node:test unit suites (engine/session/specials/tiles/helpers)
e2e/                    Playwright specs/helpers/config; e2e/screenshots/ is gitignored
tools/serve.py          LAN-friendly threaded HTTP/1.1 keep-alive static server
tools/run-e2e.mjs       root Playwright launcher + local WSL library/env fallback
tools/key_green.py      original chroma key helper
tools/slice_sheet.py    chroma-key + grid-slice + auto-trim/normalize sheet processor (ffmpeg+stdlib)
art/                    generated + optimized runtime images; see §8
audio/title-voice.mp3   final title voice; audio/takes/ has audition takes + index.html
preview/                captured screenshot/video gallery + capture.mjs/record.mjs scripts
PLAN.md / README.md / AGENTS.md / progress.json / progress.html
```

### Important constants/ids

- Screens: `#title-screen`, `#game-screen`; board `#board` (64 `button.tile[data-row][data-col][data-value]`, special tiles add `data-special="<kind>"` + `.tile-special` inline SVG badge; Color Bomb is a CSS candy ball with no sprite), effects `#fx-layer`.
- HUD: `#score`, `#best-score`, `#cascade` (formatted `×N`), `#moves`, `#buddy-legend`.
- Actions/dialogs: `#play-button`, `#how-to-play-button`, `#how-button`, `#pause-button`, `#restart-button`, `#pause-dialog`, `#resume-button`, `#pause-restart-button`, `#how-dialog`, `#how-close-button`.
- Pug: `#pug-overlay` / `.is-visible` / `aria-hidden`; `.pug-art` (transparent animated WebP with CSS drop-shadow, no bark spans). Test trigger: `#combo4-button.combo4-test` (hidden unless `?combo4=1`).
- Voice: dynamic `#title-voice` only after first title gesture (`js/audio.js`); play event: `teste:voiceplay`.
- HUD icons use generated files `art/icons/{score,best,cascade,moves,pause,restart,help}.png`; `sparkle.png`/`shuffle.png` exist unused.

## 7. Responsive layout

Targets (all e2e-tested): 393×852 iPhone 15 Pro portrait, 466×678 Duo folded portrait, 678×466 Duo folded landscape, 890×626 Duo unfolded landscape (two-pane hero with side panel/legend), 626×890 Duo unfolded portrait, 1280×800 desktop smoke.

- Portrait: compact brand + 4 HUD cards + board + 3 actions; legend/side hero hidden.
- Compact landscape ≤699px: board left + right rail (2×2 HUD, actions).
- Hero landscape ≥700px: board left + right side panel (side hero, 2×2 HUD, buddy legend, actions).
- `html`/`body` no scroll; `100dvh`/`dvw`, `env(safe-area-inset-*)`; tiles ≥44 CSS px at all target viewports; board square; container queries size board.
- Combo banner gets a reserved top gutter in compact landscape (`padding-top: 36px`) so it doesn’t overlap row 0.
- Focus ring is gated on `html[data-input="keyboard"]`; first input sets pointer vs keyboard modality in `main.js`.
- Title portrait uses `art/title-bg-portrait.jpg` full-bleed with live existing logo (`art/logo.webp`) + six live sprites; landscape uses `art/title-art.jpg` key art (lazy).
- Font stack is local system rounded fonts only; no external requests/CDNs/webfonts.

## 8. Art pipeline / generated assets

`AGENTS.md` is authoritative for art generation. Existing v2 sprites/logo in `sprites/` and `refs/` are untouched.

Additive batch generated with **Nano Banana 3 High** (`opencode/gemini-nano-banana-3#high`, OpenCode Console credits, ~$0.30 total, with user approval):
- 4 opaque 2K backgrounds, compressed with ffmpeg q2 to small JPGs:
  - `art/bg-landscape.jpg` (2720×1530 source, ~340KB)
  - `art/bg-portrait.jpg` (1530×2720 source, ~261KB)
  - `art/title-bg-portrait.jpg` (1530×2720 source, ~315KB)
  - `art/side-panel.jpg` (2720×1530 source, ~588KB)
- Chroma-green sheets (JPEG sources) + keyed slices:
  - `art/sheets/hud-icons.jpg` → `art/icons/{score,best,cascade,moves,pause,restart,help,sparkle,shuffle}.png` (128px; buddies holding icons)
  - `art/sheets/vfx.jpg` → `art/vfx/{burst,sparkle,hearts,bubbles,swirl,puff,confetti,stars,zap,ring,twinkles,rainbow}.png` (128px)
  - `art/sheets/merged-poses.jpg` → `art/merged/{coral,pink,yellow,green,blue,purple}.png` (256px, pose-mode bottom aligned)
- `art/sheets/*-keyed.png` are intermediate keyed sheets.
- `tools/slice_sheet.py` was written for keying/slicing (stronger multi-pass despill radius 4 than `key_green.py`, `--drop-small` removes detached sparkle dust for merged poses). `ffmpeg` is required; no Pillow/numpy installed.
- `art/logo.webp` — 720px-wide WebP optimized from `refs/logo-reference.png` (1.1MB → ~64KB).
- `art/title-art.jpg` — ffmpeg q2 optimized 1344×756 from `title/teste-crush-title-v2.jpg` (773KB → ~256KB).
- `art/pug-pooping.webp` — runtime match-4+ pug animation: transparent animated WebP, 640×360, 30 frames at 10fps (3.0s infinite loop), RGBA 8-bit alpha, ~443KB. Built from the user-supplied GIF by the lead: macOS Vision foreground masks for the pug + a second Vision pass for the poop crop (frames 11–29) merged in, edge un-mixing against the baked checkerboard to remove green/checker fringes, baked ground shadow removed; verified transparent on dark `#24244a` and light `#ffe6f1`. Centered via CSS at 40vw with `filter: drop-shadow(0 10px 14px rgba(90, 45, 75, 0.28))` on `.pug-art`.
- `art/pug-pooping.gif` — original user-supplied 640×360, 30-frame, 3.0s-loop pug GIF, kept in the repo **only as the source archive** (not referenced at runtime and not deployed to `gh-pages`). `art/pug.svg` was deleted.
- `preview/` gallery holds captured title/gameplay screenshots for all six viewports and two WebM videos (`preview/capture.mjs`, `preview/record.mjs`); regenerate with `node preview/capture.mjs` and `node preview/record.mjs both`. Note the preview scripts are untracked? No — `preview/` is committed; they use Chromium with mobile emulation and `?seed=42&motion=off&debug=1` (stills) or motion-on for videos. `preview/screenshots/play-*.png` currently show score 1530/moves 3 from a deterministic 3-move sequence.

## 9. Audio / OpenCode TTS notes

- `OPENAI_API_KEY` is **not** configured. `~/.local/share/opencode/auth.json` has `opencode-go` whose key is expired for Console inference. However there is an active **`opencode` OAuth device credential** accessible via `opencode auth export` (array; find `integrationID === 'opencode'` and `value.access`). **Never print/commit the token.**
- OpenCode Console speech endpoint: `POST https://opencode.ai/inference/openai/v1/audio/speech` with `Authorization: Bearer <token>`, fields `model, input, voice, response_format` (+ optional speed/instructions). Catalog models include `grok-voice-tts-1.0`, `sonic-3`, `kokoro-82m`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `voxtral-tts-3`. Model list at `GET https://opencode.ai/inference/v1/models`.
- Audition takes in `audio/takes/` (raw originals) and `audio/takes/short/` (FFmpeg shortened, normalized); `audio/takes/index.html` is the local audition gallery. TTS spent fractions of a cent across takes/transcriptions.
- **Final chosen take:** user explicitly picked Cartesia `sonic-3`, voice `helpful woman`, plain input `teste crush!` (no stretched word, no added silence). Raw: `audio/takes/sonic-helpful-clean-raw.mp3`; processed: `audio/takes/sonic-helpful-clean.mp3` and `audio/title-voice.mp3` (0.757551s, 12.6KB). Processing used ffmpeg `loudnorm=I=-16:TP=-1.5:LRA=7` + tri/cap silence only; no stretched TTS text.
- Shortened other takes for audition were made by `silenceremove` + reverse-trim + loudnorm (bash/ffmpeg, not the voice model).
- TTS song/voice disclosure: user-visible note on title footnote/dialog says AI title voice.
- Pug is **visual-only** (no bark audio; the WebP animation replaced the SVG/WOOF bubbles); if adding audio, reuse lazy-audio/gesture approach and remember WebKit test shim.

## 10. Deployment & server / environment

### Game local server

- `npm run start` → `python3 tools/serve.py --bind 0.0.0.0 --port 4173`.
- Earlier `python3 -m http.server` was slow/stalling for phones (HTTP/1.0, backlog 5); replaced with `tools/serve.py` (ThreadingHTTPServer, `HTTP/1.1`, keep-alive, queue 128, no-cache headers, logs every path except `/progress.json`).
- **WSL2 NAT gotcha:** This workspace is WSL2. `hostname -I` returns e.g. `192.168.241.206`, which is the **WSL NAT IP**, not reachable by phones on Wi-Fi. Windows host Wi-Fi was `192.168.1.207`, WSL gateway `192.168.240.1`. Windows host logs at `192.168.240.1` hitting `192.168.241.206:4173` were the Windows host/user, **not** the phone. Phone never reached WSL.
- We ran Windows Administrator PowerShell commands to add:
  - `netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=4173 connectaddress=<WSL IP> connectport=4173`
  - `New-NetFirewallRule -DisplayName "Teste Crush 4173" -Direction Inbound -Protocol TCP -LocalPort 4173 -Action Allow -Profile Any`
  - Windows IP may change; WSL IP changes on WSL restart; portproxy needs re-running with new WSL IP. Phone still did not reach it reliably; **use GitHub Pages instead** for sharing.
- User has NordLynx VPN on Windows; could block LAN inbound; AP isolation/guest Wi-Fi also possible.

### GitHub Pages deploy (live now)

- Vercel was **not** installed/authenticated in WSL; GitHub CLI `gh` is authenticated as `nd-rw` (token scopes include repo, `admin:public_key`; HTTPS push worked).
- Created public repo **https://github.com/nd-rw/teste-crush**. Initially it held only the runtime build on `main`; it now holds the full source on `main` and the deployed build on **`gh-pages`**. **GitHub Pages source = `gh-pages` branch root**, still live at **https://nd-rw.github.io/teste-crush/**.
- Last deployed commit on `gh-pages`: `3f5b373` "Deploy special candies + transparent pug WebP + 4-combo trigger" (built; live page has `js/specials.js` 200, `art/pug-pooping.webp` 200, old `art/pug.svg` removed, how-to-play special list; live Playwright check on `?seed=47&combo4=1&debug=1` verified seed-47 4-match creates `stripedCol` (score 140), tapping it activates (score 380 / moves 2), pug WebP 640×360 loads, zero console/page/4xx/external errors). Previous `gh-pages` commit was `ddee3f8` (old SVG pug build). Redeploy with the recipe below whenever main changes.
- Local `origin` is `https://github.com/nd-rw/teste-crush` (CONTEXT historically noted ssh; HTTPS is fine). If `git push` cannot prompt for credentials, use `git -c credential.helper='!gh auth git-credential' push origin main` (same for `gh-pages` inside `dist`). `gh` is authenticated as `nd-rw` with `repo` scope.
- **Push source changes:** normal `git add ... && git commit ... && git push origin main` (see credential helper note above). Never `git add -A` blindly — untracked `preview/bloodshot*` artifacts may be present and should stay untouched.
- **To redeploy after changes (when `npm test` is green):**
  ```bash
  cd /home/andrew/dev/teste-crush
  rm -rf dist && git clone --depth 1 -b gh-pages https://github.com/nd-rw/teste-crush.git dist
  mkdir -p dist/css dist/js dist/audio dist/sprites dist/art/icons dist/art/vfx dist/art/merged
  cp index.html dist/index.html
  cp css/style.css dist/css/style.css
  cp js/*.js dist/js/
  cp audio/title-voice.mp3 dist/audio/
  cp sprites/tile-0-0_256.png sprites/tile-0-1_256.png sprites/tile-0-2_256.png \
     sprites/tile-1-0_256.png sprites/tile-1-1_256.png sprites/tile-1-2_256.png dist/sprites/
  cp art/logo.webp art/title-art.jpg art/bg-landscape.jpg art/bg-portrait.jpg \
     art/title-bg-portrait.jpg art/side-panel.jpg art/pug-pooping.webp dist/art/
  cp art/icons/*.png dist/art/icons/
  cp art/vfx/*.png dist/art/vfx/
  cp art/merged/*.png dist/art/merged/
  # add any new runtime files explicitly! Do NOT copy refs/, preview/, audio/takes/, tools/, tests, e2e, AGENTS, PLAN, CONTEXT, progress.
  cd dist && git add -A && git commit -m "Update game" && git push origin gh-pages
  ```
  Wait for Pages build (poll `https://nd-rw.github.io/teste-crush/` for a new string or `gh api repos/nd-rw/teste-crush/pages/builds/latest`). Existing cache can briefly show the old page.
- `.gitignore` includes `node_modules/`, `dist/`, `playwright-report/`, `e2e/test-results/`, `e2e/screenshots/`, `.env`, `.env.local`. `e2e/screenshots/` is intentionally generated locally, not committed. `preview/` and `audio/takes/` are committed in `main` but **not** deployed to Pages.

### WSL / Bloodshot side quest (pending)

- WSL distro: **Ubuntu 22.04.5 LTS**, glibc **2.35**, FFmpeg **4.4.2**. Windows host `AndrewDesktop`; `gh` auth `nd-rw`; Docker Desktop binary exists at `/mnt/c/Program Files/Docker/Docker/resources/bin/docker` (not tested/running for this).
- **Bloodshot 0.1.1** (Anomaly/OpenCode team code-first film studio) was installed with the signed official installer to `/home/andrew/.local/bin/bloodshot` (receipt `~/.local/share/bloodshot/install.json`), but it **fails to run** on this WSL:
  - binary requires glibc 2.38+ (host has 2.35), FFmpeg 8 shared libs `libavcodec.so.62`, `libavformat.so.62`, `libswscale.so.9`, `libavutil.so.60`, `libGLU.so.1`, `libexif.so.12`.
  - `bloodshot --version` errors with missing `libGLU.so.1` / glibc version mismatches. Standalone releases support macOS arm64 + Linux x64 (newer distros); Windows standalone not available.
- User asked how to upgrade WSL to 24.04 and started `sudo do-release-upgrade` (initial output showed NO_PUBKEY warnings from third-party repos `github-cli.list`, `google-chrome.list`; these are non-fatal). As of last check `/etc/os-release` still says Ubuntu 22.04.5; user was unsure about prompts (e.g. closing apps/tabs) and may still be mid-upgrade or have aborted. **Check `ps aux | grep -E 'do-release-upgrade|apt|dpkg'` and `/etc/os-release` before assuming.**
  - Note Ubuntu 24.04 has glibc 2.39 (satisfies Bloodshot), but ships FFmpeg 6, so Bloodshot will still need FFmpeg 8 libs built/installed or use a newer container/distro (or Docker route). Key files in `/etc/apt/sources.list.d/` had Chrome repo without `signed-by` and stale keys; NO_PUBKEY warnings are unrelated to Ubuntu repos and do not block the upgrade.
  - Relevant gh auth/config and WSL portproxy/firewall changes live on the Windows host, not in this repo.
  - `tools/check-ubuntu-upgrade.sh` (committed) is a read-only progress checker. It showed the attempted `do-release-upgrade` crashed in `DistUpgradeQuirks._test_and_fail_on_tpm_fde` because `snap list` failed/timed out (snapd not working in WSL). Possible fix: enable systemd in `/etc/wsl.conf` (`[boot]\nsystemd=true`), `wsl --shutdown`, verify `snap list`, then rerun upgrade. Fresh Ubuntu 24.04+ WSL distro is another option; source is now backed up on GitHub `main` so a fresh distro can `git clone https://github.com/nd-rw/teste-crush.git` and `npm install`.
- If the user returns to Bloodshot, verify WSL version/glibc/FFmpeg first; do not claim Bloodshot works until `bloodshot --version` succeeds. Candidate next routes: finish WSL 24.04 upgrade (or install 24.04/26.04 alongside), install `libglu1-mesa libexif12` + FFmpeg 8 shared libs, or run through a newer Linux container with Docker.

## 11. Known limitations / future polish (not blocking)

From a prior fresh review (some already fixed: focus ring, combo overlap, timings, lazy audio):
- Short landscape (e.g. rotated iPhone 852×393, height ≤440) uses hero landscape layout and can clip the side panel/actions; a height-based compact fallback was proposed but not implemented. Main targets are portrait/folded/unfolded listed in PLAN.
- Best score can reset across Restart if storage writes fail (in-memory best not carried into new session when `setItem` throws).
- Fallback `<dialog>` path without native `showModal` does not dispatch a `close` event and could leave pause state stuck on old browsers.
- Invalid-swap `.is-invalid` highlight persists until next selection/sync (no auto-timeout in motion-on).
- Test suite runs e2e with `motion=off` except where noted (combo4 test uses `motion=off` too; the seed-47 pug test waits on the 3200ms timer). Only Chromium `desktop-smoke` exercises real audio; WebKit tests use the audio shim due host GStreamer missing.
- `progress.json` phase 7 originally said OpenAI TTS; actual final used OpenCode Console speech (Cartesia) and is now updated to done; dashboard labels remain stale only if not refreshed.
- If extending art: always show prompts and get approval before calling image model per `AGENTS.md`. Do not replace existing sprites/logo. If adding runtime images to deployment, remember to copy them into `dist` manually (no build script currently).
- If adding a new test that loads all images, ignore hidden lazy images (`img.loading === 'lazy' && img.offsetParent === null`) — the portrait title intentionally does not fetch landscape key art.
- Special-candy scope is section #1 only: no special+special combo table (beyond Color Bomb swapping rules), no blockers/jelly/orders/goals/levels/boosters. Mystery/Lucky only reveal specials (never blockers/objectives). Minor documented edge choices: a coconut wheel passing over a colorless Color Bomb clears it instead of converting it; if every candidate pivot cell is Mystery/Lucky, creation wins at that cell and that cell's reveal is suppressed; `?board=` fixtures remain digit-only 0..5 (special codes are supported in `createSession({ board })` fixtures used by unit tests).
- Special badges are inline SVG/CSS only; no image assets were generated or added for specials. Deployment recipe `cp js/*.js dist/js/` automatically copies the new runtime file `js/specials.js`.
