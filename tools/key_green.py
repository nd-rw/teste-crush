import sys
from collections import deque

W, H = int(sys.argv[1]), int(sys.argv[2])
buf = sys.stdin.buffer.read()
assert len(buf) == W * H * 4, (len(buf), W * H * 4)
d = bytearray(buf)

def is_bg(i):
    r = d[4*i]; g = d[4*i+1]; b = d[4*i+2]
    return g > 160 and (g - r) > 95 and (g - b) > 95

bg = bytearray(W * H)
q = deque()
for x in range(W):
    for y in (0, H - 1):
        i = y * W + x
        if not bg[i] and is_bg(i):
            bg[i] = 1; q.append(i)
for y in range(H):
    for x in (0, W - 1):
        i = y * W + x
        if not bg[i] and is_bg(i):
            bg[i] = 1; q.append(i)

while q:
    i = q.popleft()
    x = i % W; y = i // W
    if x > 0:
        j = i - 1
        if not bg[j] and is_bg(j): bg[j] = 1; q.append(j)
    if x < W - 1:
        j = i + 1
        if not bg[j] and is_bg(j): bg[j] = 1; q.append(j)
    if y > 0:
        j = i - W
        if not bg[j] and is_bg(j): bg[j] = 1; q.append(j)
    if y < H - 1:
        j = i + W
        if not bg[j] and is_bg(j): bg[j] = 1; q.append(j)

# second pass: strictly pure chroma-green pixels enclosed inside gaps (e.g. between an arm and the body)
for i in range(W * H):
    if not bg[i] and is_bg(i):
        r = d[4*i]; g = d[4*i+1]; b = d[4*i+2]
        if g > 200 and r < 110 and b < 110 and (g - r) > 110 and (g - b) > 110:
            bg[i] = 1

minx, miny, maxx, maxy = W, H, -1, -1
for i in range(W * H):
    if bg[i]:
        d[4*i+3] = 0
        continue
    x = i % W; y = i // W
    if x < minx: minx = x
    if y < miny: miny = y
    if x > maxx: maxx = x
    if y > maxy: maxy = y
    near = False
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            nx, ny = x + dx, y + dy
            if 0 <= nx < W and 0 <= ny < H and bg[ny * W + nx]:
                near = True; break
        if near: break
    if near:
        r = d[4*i]; g = d[4*i+1]; b = d[4*i+2]
        m = max(r, b)
        if g > m:
            d[4*i+1] = m

sys.stderr.write(f"BBOX {minx} {miny} {maxx} {maxy}\n")
sys.stdout.buffer.write(d)
