# Teste Crush — PoC implementation plan

**Goal of this PoC:** an **endless** Teste Crush / Candy Crush clone running as a
static web game, using the existing v2 egg-buddy sprites. No levels, no win
condition — keep matching, keep scoring, keep high-fiving forever. Works well on
iPhone 15 Pro and iPhone Duo (folded + **unfolded landscape**).

Approach: **TDD-first** (unit tests before implementation for all game logic),
**Playwright e2e** for the real UI across the target viewports, small commits per
phase, review pass at the end.

---

## 1. Scope

### In scope (PoC)

- Title screen (existing key art) → Play → endless 8×8 board of the six buddies.
- Tap-to-select + tap-adjacent-to-swap, plus swipe/drag swap (touch-first).
- Legal-swap-only (swap must create a run of 3+); illegal swaps bounce back.
- Match clearing, gravity, refill, **cascades** with increasing score multiplier.
- **Endless rules:** no move counter limit, no level target; running score,
  combo/cascade indicator, **best score persisted in `localStorage`**.
- **Dead board handling:** detect "no legal moves" and reshuffle automatically
  with a friendly message (never a stuck game).
- **High-five match beat:** matched buddies pulse/lean together with a spark,
  scale up ("merge"), then pop — animated with CSS; optional overlay using
  frames sliced from `match/testes-highfive-v2.jpg`.
- Pause / restart / How-to-play overlay (meet the six buddies, how matching works).
- Responsive layouts from `README.md` §3:
  - portrait single column (393×852 iPhone 15 Pro, 466×678 Duo folded)
  - compact landscape (678×466)
  - **two-pane hero layout** on unfolded Duo (890×626 landscape): board left,
    side panel right with logo, score, best, cascades, buddies legend.
- Respects `env(safe-area-inset-*)`, `dvh`/`dvw`, `prefers-reduced-motion`.
- No console errors; no external network dependencies at runtime.

### Out of scope for PoC (later milestones)

- Levels/goals/stars, special tiles (match-4/5 bombs, mega-merged buddy clears),
  boosters, sound/music (except the playtest-gated title voice sting in Phase 7),
  haptics, PWA manifest + home-screen icon, leaderboards, i18n, monetisation.
  (The merged-victory art and background art below can be
  deferred to whichever milestone adds them.)

---

## 2. Architecture

Plain **HTML/CSS/JavaScript, ES modules, no build step**. Node is used only for
tests and a local static server. Deterministic RNG injectable everywhere so
every rule is unit-testable without a browser.

```text
teste-crush/
├── PLAN.md                    ← this plan
├── README.md / AGENTS.md      ← existing (README gets a "run the PoC" note)
├── .opencode/agents/lead.md   ← lead = opencode-go/kimi-k3.1-pro-fast (primary)
├── .opencode/agents/worker.md ← worker = opencode-go/deepseek-v4.1-flash (subagent)
├── opencode.jsonc             ← default_agent/model + optional art-approval permission
├── index.html                 ← GAME (title + board + overlays)
├── art.html                   ← existing art gallery (moved from index.html)
├── css/style.css              ← tokens, title, board, HUD, responsive layouts, animations
├── js/
│   ├── rng.js                 ← mulberry32 seeded RNG + random helpers
│   ├── engine.js              ← PURE board logic (no DOM)
│   ├── session.js             ← PURE endless session state + resolve step (no DOM)
│   ├── tiles.js               ← tile type → sprite path + buddy names/colors
│   ├── ui.js                  ← DOM rendering + CSS animation helpers (DOM only)
│   └── main.js                ← boot, screens, input, animation orchestration
├── tests/
│   ├── engine.test.mjs        ← node:test unit tests
│   ├── session.test.mjs
│   ├── tiles.test.mjs
│   └── helpers.mjs            ← seeded board builders, tiny DOM-free fixtures
├── e2e/
│   ├── playwright.config.mjs  ← webkit + chromium, viewport projects below
│   ├── title.spec.mjs
│   ├── gameplay.spec.mjs
│   ├── layout.spec.mjs
│   └── screenshots/           ← visual baselines per viewport
├── package.json               ← devDeps @playwright/test; scripts: test, test:unit, test:e2e, start
└── (assets already committed) refs/ sprites/ match/ title/ tools/
```

**Why two logic modules:** `engine.js` = board mechanics only; `session.js` =
the endless game session (score, best, swaps, cascades, dead-board reshuffle)
as a pure function returning events the UI animates. UI code stays thin.

### Core interfaces

- `engine.js`: `createBoard`, `findMatches`, `matchedCells`, `areAdjacent`,
  `swapCells`, `canSwap`, `validMoves`, `hasValidMove`, `clearCells`,
  `applyGravity`, `shuffleBoard`, `scoreRuns` — with `{rng}` injection.
- `session.js`: `createSession({seed, storage})`, `trySwap(session, a, b)` →
  `{ ok, events }` where events are ordered steps: `swap`, `revert`,
  `match{runs,cleared,gained,cascade}`, `fall`, `spawn`, `cascade-end`,
  `reshuffle`, `score{total,best}`. Invalid swaps consume nothing and return
  a single `revert` event. `session.stats`: score, best, moves, matches,
  largestCascade. Board never ends in a dead state (`reshuffle` guarantee).

**Determinism hook for tests and e2e:** `?seed=NNN` seeds the RNG;
`?motion=off` (or `prefers-reduced-motion`) makes all animations instant so
e2e assertions are deterministic. A hidden debug hook (`window.__teste` in
`?debug=1`) exposes read-only session state for e2e assertions — no cheats.

---

## 3. TDD plan (unit, before implementation)

Run everything with `node --test tests/` (Node 20, no framework).

### Phase A — `engine.test.mjs` (RED first)

1. `createBoard`: 8×8, values in `0..5`, **no initial matches**, **has ≥ 1 legal
   move**, across ≥ 50 seeds; deterministic given the same seed.
2. `findMatches`: horizontal run of 3, vertical run of 4, multiple runs,
   intersecting L/T shapes reported as separate runs, no-match board = empty.
3. `matchedCells`: de-duplicates intersections, sorted row-major.
4. `areAdjacent`: orthogonal true; diagonal/same-cell false.
5. `swapCells` mutates; `canSwap` true only for match-producing adjacent swaps
   and **leaves the board unchanged** (invalid and valid cases).
6. `validMoves` / `hasValidMove`: hand-crafted boards with known move counts;
   dead board → 0 moves.
7. `clearCells`: sets nulls, tolerates duplicates.
8. `applyGravity`: column holes collapse preserving order, no nulls left,
   top refills in range, other columns untouched, deterministic with seed.
9. `shuffleBoard`: no matches, has legal move, valid values, dimensions kept.
10. `scoreRuns`: 3-match = 90 at cascade 1; cascades multiply; 4-run +20,
    5-run +40; unique-cell de-dupe on intersecting runs.

### Phase B — `session.test.mjs`

1. New session: score 0, valid board, `best` loaded from injected storage.
2. Valid swap: consumes one move, score increases by the engine's scoring,
   board stable afterwards (no matches, has legal move).
3. Cascades: seeded board that chains ≥ 2 clears → events ordered
   match → fall → spawn → match(cascade 2) → cascade-end; multiplier applied.
4. Invalid swap: `ok:false`, single `revert` event, score/moves unchanged.
5. Dead board: forced no-move state → automatic `reshuffle` event, then
   `hasValidMove === true`, score preserved, no matches on the new board.
6. Endless invariant: after ≥ 50 seeded swaps, game is always playable
   (no matches pending, ≥ 1 legal move, score never decreases).
7. Best-score persistence: new best written to storage; worse scores don't
   overwrite; reload (new session, same storage) restores best.

### Phase C — `tiles.test.mjs`

- Exactly 6 types, each with a distinct name, colour and sprite path; paths
  point at real committed `sprites/*_256.png` files (existence check).

---

## 4. E2E plan (Playwright)

`@playwright/test` as the only devDependency; `npx playwright install webkit
chromium` (one-time browser download). Static server for tests:
`python3 -m http.server 4173` or `npx http-server` from the repo root.

**Projects (device matrix from README §3):**

| Project | Viewport | DPR | Touch | Engine |
|---|---|---|---|---|
| `iphone15pro` | 393×852 portrait | 3 | yes | webkit |
| `duo-folded-portrait` | 466×678 | 3 | yes | webkit |
| `duo-folded-landscape` | 678×466 | 3 | yes | webkit |
| **`duo-unfolded-landscape`** | **890×626** | 3 | yes | webkit |
| `duo-unfolded-portrait` | 626×890 | 3 | yes | webkit |
| `desktop-smoke` | 1280×800 | 1 | no | chromium |

**Specs:**

- `title.spec.mjs`: title art loads (no 404s), Play button is reachable and has
  an accessible name; Play enters the board; all 6 sprite images decode OK.
- `gameplay.spec.mjs` (seeded, `motion=off`, `debug=1`):
  - board renders exactly 64 square tiles.
  - seeded valid swap: score changes by the expected amount, move counted,
    cascades resolve, no error logs.
  - seeded invalid swap: shake/revert class applied, score unchanged.
  - tap-select → tap-adjacent path and drag-swap path both work (pointer events).
  - forced dead board → reshuffle message, board playable again.
  - best score survives a page reload.
  - console/pageerror collected; must be empty.
- `layout.spec.mjs`: per viewport —
  - no horizontal overflow; `document.scrollingElement.scrollHeight` fits the
    viewport (no scrolling needed to see the whole board);
  - board fully within the viewport and square; every tile ≥ 44 CSS px;
  - `890×626` landscape: side panel visible and to the right of the board;
    portrait projects: side panel hidden/collapsed, HUD compact;
  - live resize portrait → unfolded landscape (simulating fold/unfold) keeps
    the same score/board and shows no error;
  - reduced-motion run: no transition/animation delays (instant mode);
  - **screenshot per viewport** stored under `e2e/screenshots/` as visual
    baselines to eyeball the actual look on iPhone 15 Pro vs unfolded Duo.

---

## 5. Work phases & commits (lead = Kimi, workers = DeepSeek Flash)

| # | Phase | Owner | Deliverable |
|---|---|---|---|
| 0 | Repo setup: roles config (`.opencode/agents/lead.md`, `worker.md`, `opencode.jsonc`), `package.json`, `.gitignore` update, move gallery to `art.html`, `start`/`test` scripts, Playwright config | lead | `chore: PoC scaffolding, roles and test setup` |
| 1 | `js/rng.js`, `js/engine.js` **TDD** | worker | `feat(engine): match-3 board logic with unit tests` |
| 2 | `js/session.js` + `js/tiles.js` **TDD** | worker | `feat(session): endless session, cascades, best score, reshuffle` |
| 3 | `index.html`, `css/style.css`, `js/tiles.js` wiring, `js/ui.js` — title + board + HUD + responsive layouts | lead (with worker for CSS if useful) | `feat(ui): title screen, board, HUD, responsive layouts` |
| 4 | `js/main.js` input + resolution/animation orchestration + How-to-play/pause | lead | `feat(game): touch input, match resolution, high-five beat` |
| 5 | e2e specs + viewport screenshots; fix anything they catch | worker + lead | `test(e2e): gameplay and layout coverage` |
| 6 | Polish & review: animation feel, iOS Safari quirks, Duo unfolded layout audit (fresh review subagent), README "run the PoC" section | lead + reviewer | `fix: polish and review findings` |
| 7 | **Playtest gate + title voice sting:** wait for the user to playtest and explicitly approve the polished, running game; then generate 3–5 takes of “Testeeeee… CRUSH!” with pay-as-you-go **OpenAI TTS**, choose the best together and process it with FFmpeg | user approval → lead | `feat(audio): approved Testeeeee CRUSH title voice` |

**Phase 7 must not start early.** The game must be running and polished, and the
user must confirm their playtest first. Until then: no TTS API calls, no audio
assets and no audio wiring. After approval, OpenAI TTS is the first choice;
3–5 short variations should cost only a few cents in usage-based API spend.
FFmpeg may trim, normalize and convert the selected take. If the takes are too
flat, ask before switching to a subscription service such as ElevenLabs; do not
incur a subscription automatically. No background music or other sound is added.

Each phase: write failing tests first where applicable → implement → run tests →
commit. No phase merges with failing tests.

---

## 6. Art needed for this PoC

**No new image generation is required for the PoC.** Everything visual is
already in the repo:

- Six transparent tile sprites: `sprites/tile-*_256.png` (+ 416 px masters).
- Title screen: `title/teste-crush-title-v2.jpg`.
- Match/high-five reference strip: `match/testes-highfive-v2.jpg`.
- Board/HUD/backgrounds: CSS gradients, pastel tokens and small CSS/SVG
  sparkles/confetti (free, sharp at any DPR, tiny download).

**Free local processing only (no model calls):**

- Optionally slice `match/testes-highfive-v2.jpg` into its 4 frames and key
  them with `tools/key_green.py` for an animated high-five overlay.
- Crop a home-screen icon later from the existing title art if/when we add a
  PWA manifest.

**Optional image generations (Nano Banana 3 High, ~3–5¢ each, only after prompt
approval per `AGENTS.md`) — deferred, not needed to finish the PoC:**

1. **Merged "victory pose" sheet** — same six buddies but bigger, arms raised,
   post-merge celebration pose, 3:2 1K sheet keyed into 6 tiles. Makes the merge
   animation look hand-drawn instead of just a scale-up. (~4¢)
2. **Unfolded-Duo background art** — soft pastel candy-science-playroom
   background (16:9) for the two-pane hero layout. CSS gradient is the PoC
   default; this is a pure visual upgrade. (~4¢)
3. **PWA/home-screen icon** — 1:1 1K app icon (logo + one buddy), only when we
   add the manifest. (~4¢)

If we want the PoC to look especially nice for ~8¢, items 1 and 2 are the only
two worth doing — and both are optional.

---

## 7. Definition of done (PoC)

- [ ] `node --test tests/` green (engine, session, tiles) with the cases above.
- [ ] `npx playwright test` green on all six viewport projects; screenshots captured.
- [ ] Endless play never dead-ends (reshuffle works) and score/best behave correctly.
- [ ] Tap and drag swaps both work; invalid swaps bounce without penalty.
- [ ] High-five merge beat plays on matches; reduced-motion instant mode works.
- [ ] Layout looks intentional at 393×852, 466×678, 678×466, 890×626, 626×890.
- [ ] No runtime network dependencies, no console errors, sprites all local.
- [ ] One commit per phase; README explains `npm run start` / `npm test`.
- [ ] No unapproved image generation; any optional art approved by you first.
- [ ] Polished game playtested and explicitly approved by you before Phase 7.
- [ ] Only after that approval: OpenAI TTS title-voice variations generated, best
  take selected with you, processed with FFmpeg and wired into the title screen.
