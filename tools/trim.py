#!/usr/bin/env python3
"""Trim a Chrome screenshot to its content, so no row of the ledger is cut in half.

  python3 tools/trim.py <png> rule     crop to the last full-width hairline (table shots)
  python3 tools/trim.py <png> content  crop to the last painted row + 24px (detail shots)
"""
import sys
from PIL import Image

path, mode = sys.argv[1], sys.argv[2]
im = Image.open(path).convert('RGB')
w, h = im.size
px = im.load()


def is_ink_line(p):
    r, g, b = p
    return r < 240 and g < 238 and b < 231 and abs(r - g) < 8 and abs(g - b) < 10


found = None
y = h - 3
if mode == 'rule':
    while y >= 800:
        hit = tot = 0
        for x in range(40, w - 40, 4):
            tot += 1
            if is_ink_line(px[x, y]):
                hit += 1
        if tot and hit / tot > 0.85:
            found = y
            break
        y -= 1
    if found is not None:
        im = im.crop((0, 0, w, found + 2))
else:
    while y >= 800:
        hit = 0
        for x in range(40, w - 40, 4):
            r, g, b = px[x, y]
            if abs(r - 247) > 10 or abs(g - 244) > 10 or abs(b - 238) > 10:
                hit += 1
        if hit >= 3:
            found = y
            break
        y -= 1
    if found is not None:
        im = im.crop((0, 0, w, min(h, found + 24)))

im.save(path, optimize=True)
print(path, im.size)
