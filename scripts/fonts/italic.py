"""Sky Log Italic and Bold Italic: the upright Sky Log glyphs slanted in whole pixels.

Each row moves one pixel right for every three rows above the baseline (about 18 degrees).
Descenders move left of the origin and tuck under the previous letter. Advances are unchanged.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build, extra
from build import bits

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = 6   # bottom row of a cap; rows below it are descenders
STEP = 3   # rows per pixel of slant
ANGLE = -round(math.degrees(math.atan(1 / STEP)), 2)


def shear(cells):
    return {(x + (BASE - y) // STEP, y) for x, y in cells}


def upright(bold):
    """The same glyph set build.py compiles for Sky Log Regular or Bold."""
    body = build.load(f'{HERE}/body.txt')
    g = {**body['punct'], **body['log']}
    g.update({c: bits(t) for c, t in build.FIX['log'].items()})
    g.update(extra.log_extras(g))
    if not bold:
        return g
    stems = {'M': (0, 2, 4), 'W': (0, 2, 4), 'm': (0, 2, 4), 'w': (0, 2, 4)}
    keep = set('%#@&$*…©®™€§¶«»≈¹²³ªº¦')
    out = {}
    for c, (cells, w) in g.items():
        if c in keep: out[c] = cells, w
        elif c in stems: out[c] = build.widen(cells, stems[c]), w + len(stems[c])
        else: out[c] = build.smear(cells), w + 1
    return out


if __name__ == '__main__':
    for bold in (False, True):
        g = {c: (shear(cells), w) for c, (cells, w) in upright(bold).items()}
        build.build('Sky Log', g, 7, 5, bold=bold, space=3, italic_angle=ANGLE)
