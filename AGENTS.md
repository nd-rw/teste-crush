# Teste Crush! — game workspace

Repo: `/home/andrew/dev/teste-crush` · Match-3 web game (Candy Crush–like)
starring six cute, G-rated, educational-cartoon "teste" egg buddies. Targets
iPhone 15 Pro and iPhone Duo (folded outer screen + unfolded 7.6″ landscape) —
see `README.md` for the full theme, game concept and device/layout specs.

**v2 art is the approved base. The earlier glossy-gummy v1 look was retired and
deleted — never generate gummy/jelly-blob characters.**

## Base references — ALWAYS pass these to `generate_image`

Pass as `images` (in this order) for any new game art:

1. `refs/base-reference-v2.jpg` — approved v2 sprite sheet (six egg buddies,
   3×2 grid on chroma green). **Primary character, palette and style anchor.**
2. `refs/style-ref-character.png` — original hand-drawn reference character
   (egg body, dark-brown outline, curved tube on top, big round eyes, rosy
   cheeks, tiny arms/legs). **Style anchor.**
3. `refs/logo-reference.png` — transparent "teste crush!" candy logo.
   Add only for logo/title/branding work.

In prompts, tell the model to match the attached reference images exactly:
same egg-shaped oval buddies, same dark-brown ink outlines, soft flat cel
shading, big round eyes with catchlights, rosy cheeks, tiny arms and legs,
small curved tube tucked behind the top of the head. Tell it **not** to copy
the reference's grid background, banner, lettering or props.

## Approved v2 cast (sheet order = 3 columns × 2 rows)

| Cell | File (`sprites/`) | Body colour | Mood / pose | One accessory |
|---|---|---|---|---|
| 0,0 | `tile-0-0.png` | warm coral red | joyful open smile, thumbs-up | sporty yellow-white sweatband |
| 0,1 | `tile-0-1.png` | strawberry pink | sleepy, half-closed eyes | nightcap with pom-pom |
| 0,2 | `tile-0-2.png` | butter yellow | winking, cheeky grin, hand on hip | small red bow tie |
| 1,0 | `tile-1-0.png` | soft pastel green | surprised, hands on cheeks | tiny two-leaf sprout |
| 1,1 | `tile-1-1.png` | powder blue | shy, hands clasped, blushing | tiny round glasses |
| 1,2 | `tile-1-2.png` | lavender purple | excited, starry eyes, arms raised | small striped party hat |

Match-3 rule: every tile must be instantly distinguishable — **distinct
light pastel/skin-like body colour with a gentle candy tint + at most one
small accessory**. Same shape/cut for all six.

## Generation settings (Nano Banana via OpenCode)

- Tool: `generate_image`, model `opencode/gemini-nano-banana-3#high`, `1K`.
- Aspect ratios: sprite sheet **3:2** (→ 1248×832); storyboards / title
  screens **16:9** (→ 1344×756).
- Background for sprites and strips: **solid flat chroma green `#00FF00`**,
  no gradient, no texture, no shadows on the background, generous margins,
  nothing else in frame, **no text / labels / grid lines / watermark**.
- Keep it G-rated educational cartoon; no anatomical detail.
- Cost reference: ~$0.03–0.05 per 1K image from the Console prepaid balance
  (not covered by Go). Always show the user the prompt and get approval
  before calling the image model.

## Post-processing

`tools/key_green.py W H` reads raw RGBA on stdin, keys out the chroma green
(border flood-fill + strict enclosed-pocket pass + edge despill), writes RGBA
to stdout and `BBOX x0 y0 x1 y1` to stderr.

```sh
# example: key a 1248x832 sheet, then slice 416x416 cells
ffmpeg -v error -i sheet.jpg -vf format=rgba -frames:v 1 -f rawvideo - \
  | python3 tools/key_green.py 1248 832 2>bbox.txt \
  | ffmpeg -y -v error -f rawvideo -pix_fmt rgba -s 1248x832 -i - -frames:v 1 sprites/sheet-transparent.png
```

- Cells are even grid slices: 1248/3 × 832/2 = **416×416**; save a lanczos
  `_256.png` next to each tile.
- Verify cutouts on a dark background (`overlay` on `0x24244a`) — watch for
  green pockets enclosed by arms/accessories, and green fringes.

## Layout

- `refs/` — base references (do not modify)
- `sprites/` — transparent v2 tiles (416px + 256px), `sheet-transparent.png`, `preview-on-dark.png`
- `match/testes-highfive-v2.jpg` — 4-frame high-five / merge strip (powder-blue buddy)
- `title/teste-crush-title-v2.jpg` — title screen with "teste crush!" logo + six buddies
- `tools/key_green.py` — chroma key + bbox helper
- `index.html` — visual gallery of everything
