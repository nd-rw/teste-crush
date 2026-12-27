# Teste Crush!

A cute, cheeky **match-3 web game** (Candy Crush–like) starring six wholesome
cartoon "teste" egg buddies, built to feel great on **iPhone 15 Pro** and on
**iPhone Duo** — both folded (small outer screen) and **unfolded** (7.6″ inner
screen in landscape).

> "Teste" is Portuguese for testicle. The tone is **G-rated, educational,
> biology-class cute** — like *I Heart Guts* / *The Awkward Yeti* — never crude
> or sexual. Cute > crude is the whole brand.

---

## 1. Theme & world

- **Premise:** six little egg-shaped biology buddies (each a single friendly
  "teste" character with a curved tube behind the head, big round eyes, rosy
  cheeks, tiny arms and legs) live in a pastel candy-land science playroom.
- **Title:** `teste crush!` in chunky glossy pink-to-orange candy lettering with
  hearts and sparkles, sitting over mint grid-paper skies, DNA doodles,
  lollipops, bubbles and a smiling microscope.
- **Vibe:** bright pastel palette, clean dark-brown ink outlines, soft flat cel
  shading, rounded shapes, lots of sparkles and confetti. Friendly, silly,
  huggable.
- **Match fantasy:** when three identical buddies line up, they **high-five and
  merge** into a bigger, extra-happy buddy.

### The cast (six tile types — must stay instantly distinguishable)

| Tile (`sprites/`) | Body colour | Mood / pose | One small accessory |
|---|---|---|---|
| `tile-0-0.png` | warm coral red | joyful open smile, thumbs-up | sporty yellow-white sweatband |
| `tile-0-1.png` | strawberry pink | sleepy, half-closed eyes | nightcap with pom-pom |
| `tile-0-2.png` | butter yellow | winking, cheeky grin, hand on hip | small red bow tie |
| `tile-1-0.png` | soft pastel green | surprised, hands on cheeks | tiny two-leaf sprout |
| `tile-1-1.png` | powder blue | shy, hands clasped, blushing | tiny round glasses |
| `tile-1-2.png` | lavender purple | excited, starry eyes, arms raised | small striped party hat |

Design rule for any new tile/art: same egg body shape and cut for all six,
**distinct light pastel / skin-like body colour with a gentle candy tint**, and
**at most one small accessory**. Every tile must be identifiable by colour alone
at 44 px on a phone screen.

---

## 2. The game (what we're building)

**Genre:** swap-to-match-3 puzzle, touch-first, single-player, runs entirely in
the browser (static web app — no server required to play).

### Core loop

1. **Title screen** — logo + the six buddies + Play button (art:
   `title/teste-crush-title-v2.jpg`).
2. **Board** — 8×8 grid of the six buddies. Tap a buddy then an adjacent buddy
   (or swipe/drag) to swap. Only swaps that create a line of 3+ are allowed.
3. **Match** — matched buddies play the **high-five merge** beat
   (`match/testes-highfive-v2.jpg`: pair → lean in → high-five with spark →
   merged bigger buddy), then clear and pop with particles/score.
4. **Gravity & cascades** — tiles fall in, new buddies drop from the top, chain
   reactions multiply the score.
5. **Goals & limits** — per-level move limit and target (score, clear N of a
   colour, etc.); win/lose overlay with retry.
6. **Polish** — juicy but optional extras: special tiles for 4-/5-matches
   (e.g. a "bigger merged buddy" that clears a row/column or a 3×3), combo
   callouts, gentle haptics, light science-playroom ambience.

### Suggested screens

- **Splash/Title** — key art, Play, How to play.
- **Game** — compact HUD (level, score, moves, goal progress) + board.
- **Pause / Level complete / Out of moves** — pastel cards with buddy reactions.
- **Collection / How to play** — meet the six buddies, explain the high-five rule.

### Technical direction (to be built)

- Pure static **HTML/CSS/JavaScript** (framework optional; keep bundle small
  and offline-capable). Works in iOS Safari with no install.
- Canvas or DOM tiles — either is fine, but animation must hold 60 fps (and not
  fight 120 Hz ProMotion).
- **Touch input:** tap-to-select + tap-to-swap and drag/swipe; ≥ 44 pt touch
  targets; `touch-action: none` on the board; no double-tap zoom.
- **No fixed pixel layout:** fluid board sized from viewport (`dvh`/`dvw`),
  `env(safe-area-inset-*)` respected (Dynamic Island, rounded corners, home
  indicator). Same game state survives rotation and fold/unfold.
- **Assets:** preload the six tile sprites (`_256.png` at 3× DPR is plenty),
  use CSS transforms/opacity for motion, respect `prefers-reduced-motion`.
- No sound/asset dependencies on external CDNs.

---

## 3. Target devices & responsive design (researched specs)

### iPhone 15 Pro (2023)

| Spec | Value |
|---|---|
| Display | 6.1″ Super Retina XDR OLED, **2556 × 1179** px @ 460 ppi, 19.5:9, ProMotion 1–120 Hz, Dynamic Island |
| Brightness | 1000 nits typical, 1600 HDR, 2000 outdoor |
| Chip | A17 Pro |
| Size / weight | 146.6 × 70.6 × 8.25 mm · 187 g |
| Logical viewport (Safari, portrait) | **≈ 393 × 852 CSS pt** @3× DPR (safe areas: ~59 pt top, 34 pt bottom) |

### iPhone Duo (2026, Apple's first foldable)

| | Outer display (closed) | Inner display (unfolded) |
|---|---|---|
| Size | 5.4″ Super Retina XDR OLED | **7.6″** Super Retina XDR OLED folding, nano-texture, wide-angle OLEDs |
| Resolution | **1398 × 2034** px @ 460 ppi | **1878 × 2670** px @ 430 ppi |
| Aspect (native) | portrait ~0.69:1 | **landscape ~1.42:1 (≈ 10:7, "passport" shape)** |
| Refresh / HDR | ProMotion up to 120 Hz, 1000 typ / 1600 HDR / 3000 outdoor nits | same |
| Logical viewport (Safari, @3×) | **≈ 466 × 678 CSS pt portrait** (678 × 466 landscape) | **≈ 890 × 626 CSS pt landscape** (626 × 890 portrait) |
| Physical | 117.8 × 84.1 × 11.3 mm (closed) | 164.6 × 117.8 × 5.2 mm (open), 254 g, 5.2 mm thin |
| Chip / extras | A20 Pro, Ceramic Shield 2, Dynamic Island on both displays, rounded corners, Apple Pencil (USB-C) | same |

Both Duo displays use the same rounded-corner / Dynamic Island treatment and
share a similar aspect ratio, so unfolding keeps the same game on a much bigger
canvas. Sources: Apple Support tech specs (`support.apple.com/en-us/148588`,
`support.apple.com/en-us/111829`).

### Size difference → layout rules

The game must look intentional, not stretched, at all four real-world sizes:

| Context | Viewport (CSS pt) | Layout |
|---|---|---|
| iPhone 15 Pro portrait | 393 × 852 | Single column: compact HUD top, board = `min(100vw − 2·gutter, 100dvh − HUD − footer)`, safe-area padding, thumb-friendly |
| iPhone Duo closed, portrait | 466 × 678 | Same single column; shorter height → slightly tighter HUD, board fits remaining height, no scrolling |
| iPhone Duo closed, landscape | 678 × 466 | Compact two-pane or tight single column; board still fully visible without scroll |
| **iPhone Duo unfolded, landscape** | **890 × 626** | **Two-pane hero layout:** board on the left (~48–55 % width, square, centered vertically) + side panel on the right with logo, score/moves/goal cards, high-five buddy preview / collection strip, pause & boosters. Background art fills the whole 7.6″ screen edge-to-edge; no letterboxing, no wasted space |

- Drive everything from **`dvh`/`dvw`, `clamp()`, CSS grid and container/media
  queries** — never hard-coded device pixels. Treat unfolded landscape
  (`orientation: landscape` and `min-width: ~700px`) as its own first-class
  layout, not just a scaled-up phone.
- Handle **live fold/unfold and rotation** (`resize` / `ResizeObserver` /
  `matchMedia`): keep state, recompute tile size smoothly.
- Keep the **title screen art** (`1344 × 756`, 16:9) as a full-bleed cover on
  portrait and a centered/right-weighted hero on the unfolded landscape canvas.
- Tile sprite resolution: 256 px versions displayed at 56–96 CSS px look crisp
  at 3× DPR; use the 416 px masters only if tiles exceed ~128 CSS px.
- Test matrix to verify in Safari / responsive mode:
  `393×852`, `466×678`, `678×466`, `890×626`, `626×890`.

---

## 4. Repo layout & assets

```text
teste-crush/
├── README.md                    ← this file: theme, game concept, device specs
├── AGENTS.md                    ← art-generation rules for agents (base refs, cast, settings)
├── index.html                   ← visual gallery of all current art
├── refs/                        ← generation references (do not modify)
│   ├── base-reference-v2.jpg       approved 6-tile sheet, 1248×832 (primary base)
│   ├── style-ref-character.png     original hand-drawn style anchor
│   └── logo-reference.png          transparent "teste crush!" candy logo, 934×584
├── sprites/                     ← transparent tile cutouts, 416×416 + 256×256, plus sheet-transparent.png & preview-on-dark.png
├── match/testes-highfive-v2.jpg ← 4-frame high-five / merge strip (16:9, 1344×756)
├── title/teste-crush-title-v2.jpg ← title screen key art with logo + six buddies (16:9, 1344×756)
└── tools/key_green.py           ← chroma-green keying + bbox helper for new sprite sheets
```

**Art status:** v2 egg-buddy art is the approved base; the earlier glossy-gummy
v1 look was retired and removed. No game code exists yet — this repo currently
holds the art, references and specs.

---

## 5. Roadmap

- [ ] Scaffold static web game (title screen → board → match/high-five → HUD → win/lose)
- [ ] Implement responsive layouts for the size table above (portrait phone + unfolded Duo two-pane)
- [ ] Add tile tap/drag swap, gravity, cascades, scoring, moves, level goals
- [ ] Animate high-five merge on match (4-frame strip or CSS/sprite animation)
- [ ] Special tiles (4+ matches → bigger merged buddy with row/column/area clear)
- [ ] Polish: particles, haptics, sound, reduced-motion, PWA manifest + home-screen icon
- [ ] Test on-device in iOS Safari at `393×852`, `466×678`, `890×626`
