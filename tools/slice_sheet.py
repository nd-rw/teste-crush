#!/usr/bin/env python3
"""Chroma-key and slice an evenly gridded sheet into cropped, normalized PNGs.

Uses only ffmpeg + Python's standard library (no Pillow/numpy required).
Grid cells are read row-major; each cell's alpha bounding box (alpha >= 16) is
trimmed, uniformly scaled, and centered on a transparent square canvas.

Usage:
  python3 tools/slice_sheet.py sheet.jpg out_dir --rows 3 --cols 3 --size 128 \
      --names score,best,cascade,moves,pause,restart,help,sparkle,shuffle \
      [--mode fit|pose] [--pad 8] [--keyed out-keyed.png]
"""
import argparse
import json
import os
import subprocess
import sys
from collections import deque


def probe_width_height(path):
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "json",
            path,
        ]
    )
    info = json.loads(out)["streams"][0]
    return int(info["width"]), int(info["height"])


def decode_rgba(path, width, height):
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            path,
            "-vf",
            "format=rgba",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    expected = width * height * 4
    if len(raw) != expected:
        raise ValueError(f"{path}: decoded {len(raw)} bytes, expected {expected}")
    return bytearray(raw)


def encode_rgba_png(raw, width, height, path):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            f"{width}x{height}",
            "-i",
            "-",
            "-frames:v",
            "1",
            path,
        ],
        input=bytes(raw),
        check=True,
    )


def scale_rgba(raw, width, height, new_width, new_height):
    if new_width == width and new_height == height:
        return raw
    out = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            f"{width}x{height}",
            "-i",
            "-",
            "-vf",
            f"scale={new_width}:{new_height}:flags=lanczos",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ],
        input=bytes(raw),
    )
    if len(out) != new_width * new_height * 4:
        raise ValueError("ffmpeg returned unexpected scaled byte length")
    return bytearray(out)


def key_chroma_green(data, width, height):
    """Same border flood + enclosed-pocket + despill rules as key_green.py."""
    n = width * height

    def is_bg(i):
        r = data[4 * i]
        g = data[4 * i + 1]
        b = data[4 * i + 2]
        return g > 160 and (g - r) > 95 and (g - b) > 95

    bg = bytearray(n)
    q = deque()
    for x in range(width):
        for y in (0, height - 1):
            i = y * width + x
            if not bg[i] and is_bg(i):
                bg[i] = 1
                q.append(i)
    for y in range(height):
        for x in (0, width - 1):
            i = y * width + x
            if not bg[i] and is_bg(i):
                bg[i] = 1
                q.append(i)

    while q:
        i = q.popleft()
        x = i % width
        y = i // width
        if x > 0:
            j = i - 1
            if not bg[j] and is_bg(j):
                bg[j] = 1
                q.append(j)
        if x < width - 1:
            j = i + 1
            if not bg[j] and is_bg(j):
                bg[j] = 1
                q.append(j)
        if y > 0:
            j = i - width
            if not bg[j] and is_bg(j):
                bg[j] = 1
                q.append(j)
        if y < height - 1:
            j = i + width
            if not bg[j] and is_bg(j):
                bg[j] = 1
                q.append(j)

    for i in range(n):
        if not bg[i] and is_bg(i):
            r = data[4 * i]
            g = data[4 * i + 1]
            b = data[4 * i + 2]
            if g > 200 and r < 110 and b < 110 and (g - r) > 110 and (g - b) > 110:
                bg[i] = 1

    # Multi-pixel edge despill: JPEG chroma subsampling bleeds the green backdrop
    # 2-3px into anti-aliased silhouette edges. Walk that far inward from every
    # background pixel and clamp any leftover green excess to the red/blue max.
    for i in range(n):
        if bg[i]:
            data[4 * i + 3] = 0
    edge = bytearray(bg)
    for _ in range(4):
        frontier = []
        for i in range(n):
            if edge[i]:
                continue
            x = i % width
            y = i // width
            near = False
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < width and 0 <= ny < height and edge[ny * width + nx]:
                        near = True
                        break
                if near:
                    break
            if near:
                frontier.append(i)
        if not frontier:
            break
        for i in frontier:
            edge[i] = 1
            r = data[4 * i]
            g = data[4 * i + 1]
            b = data[4 * i + 2]
            m = max(r, b)
            if g > m:
                data[4 * i + 1] = m
    return data


def drop_small_components(data, sheet_width, x0, y0, w, h, alpha_min, min_area):
    """Clear tiny detached specks (sparkle dust) inside one cell."""
    if min_area <= 0:
        return
    seen = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            local = y * w + x
            if seen[local]:
                continue
            src = ((y0 + y) * sheet_width + x0 + x) * 4 + 3
            if data[src] < alpha_min:
                continue
            comp = []
            q = deque([(x, y)])
            seen[local] = 1
            while q:
                cx, cy = q.popleft()
                comp.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if nx < 0 or ny < 0 or nx >= w or ny >= h:
                        continue
                    nl = ny * w + nx
                    if seen[nl]:
                        continue
                    sidx = ((y0 + ny) * sheet_width + x0 + nx) * 4 + 3
                    if data[sidx] < alpha_min:
                        continue
                    seen[nl] = 1
                    q.append((nx, ny))
            if len(comp) < min_area:
                for cx, cy in comp:
                    idx = ((y0 + cy) * sheet_width + x0 + cx) * 4 + 3
                    data[idx] = 0


def cell_bbox(data, sheet_width, x0, y0, w, h, alpha_min=16):
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        base = ((y0 + y) * sheet_width + x0) * 4
        for x in range(w):
            if data[base + 4 * x + 3] >= alpha_min:
                if x < minx:
                    minx = x
                if y < miny:
                    miny = y
                if x > maxx:
                    maxx = x
                if y > maxy:
                    maxy = y
    if maxx < minx:
        return None
    return minx, miny, maxx + 1, maxy + 1


def crop_cell(data, sheet_width, x0, y0, w, h):
    out = bytearray(w * h * 4)
    for y in range(h):
        src = ((y0 + y) * sheet_width + x0) * 4
        dst = y * w * 4
        out[dst : dst + w * 4] = data[src : src + w * 4]
    return out


def place_on_canvas(scaled, w, h, size, mode):
    canvas = bytearray(size * size * 4)
    if mode == "pose":
        dx = (size - w) // 2
        dy = size - h
    else:
        dx = (size - w) // 2
        dy = (size - h) // 2
    for y in range(h):
        ty = dy + y
        if ty < 0 or ty >= size:
            continue
        for x in range(w):
            tx = dx + x
            if tx < 0 or tx >= size:
                continue
            src = (y * w + x) * 4
            dst = (ty * size + tx) * 4
            a = scaled[src + 3]
            if a == 0:
                continue
            sr, sg, sb = scaled[src], scaled[src + 1], scaled[src + 2]
            if a == 255:
                canvas[dst : dst + 4] = bytes((sr, sg, sb, 255))
                continue
            # Straight alpha-over onto transparent canvas (unpremultiplied).
            da = canvas[dst + 3]
            out_a = a + (da * (255 - a)) // 255
            if out_a == 0:
                continue
            for c, v in enumerate((sr, sg, sb)):
                dv = canvas[dst + c]
                canvas[dst + c] = (v * a + dv * da * (255 - a) // 255) // out_a
            canvas[dst + 3] = out_a
    return canvas


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input")
    parser.add_argument("out_dir")
    parser.add_argument("--rows", type=int, required=True)
    parser.add_argument("--cols", type=int, required=True)
    parser.add_argument("--size", type=int, default=128)
    parser.add_argument("--pad", type=int, default=8)
    parser.add_argument("--mode", choices=("fit", "pose"), default="fit")
    parser.add_argument("--names", required=True)
    parser.add_argument("--keyed", default=None)
    parser.add_argument("--skip-empty", action="store_true")
    parser.add_argument("--drop-small", type=int, default=0,
                        help="clear detached alpha components smaller than this many pixels")
    args = parser.parse_args()

    names = [n.strip() for n in args.names.split(",") if n.strip()]
    if len(names) != args.rows * args.cols:
        raise SystemExit(f"expected {args.rows * args.cols} names, got {len(names)}")
    width, height = probe_width_height(args.input)
    data = decode_rgba(args.input, width, height)
    key_chroma_green(data, width, height)
    if args.keyed:
        encode_rgba_png(data, width, height, args.keyed)

    cell_w = width // args.cols
    cell_h = height // args.rows
    inner = args.size - 2 * args.pad
    os.makedirs(args.out_dir, exist_ok=True)
    for index, name in enumerate(names):
        row = index // args.cols
        col = index % args.cols
        x0 = col * cell_w
        y0 = row * cell_h
        bbox = cell_bbox(data, width, x0, y0, cell_w, cell_h)
        if bbox is None:
            if args.skip_empty:
                print(f"skip empty {name}")
                continue
            raise SystemExit(f"cell {row},{col} ({name}) is empty after keying")
        minx, miny, maxx, maxy = bbox
        bw = maxx - minx
        bh = maxy - miny
        cropped = crop_cell(data, width, x0 + minx, y0 + miny, bw, bh)
        if args.mode == "pose":
            scale = min(inner / bh, inner / bw)
        else:
            scale = min(inner / bw, inner / bh)
        nw = max(1, round(bw * scale))
        nh = max(1, round(bh * scale))
        scaled = scale_rgba(cropped, bw, bh, nw, nh)
        canvas = place_on_canvas(scaled, nw, nh, args.size, args.mode)
        out_path = os.path.join(args.out_dir, f"{name}.png")
        encode_rgba_png(canvas, args.size, args.size, out_path)
        print(f"{out_path}: cell {row},{col} bbox {bw}x{bh} -> {nw}x{nh}")


if __name__ == "__main__":
    main()
