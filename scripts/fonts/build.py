"""Compile the bitmap sources into TTF and WOFF2. 16 bitmap pixels = 1 em."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extra
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
PX, EM = 64, 1024

def load(path):
    fonts, cur, rows, chars, buf = {}, None, None, None, []
    for n, line in enumerate(open(path, encoding='utf8'), 1):
        t = line.split()
        if not t: continue
        if t[0] == '@font': cur = fonts.setdefault(t[1], {}); chars = None; continue
        if t[0] == '@rows': rows = (int(t[1]), int(t[2])); chars = None; continue
        if chars is None: chars, buf = t, []; continue
        if len(t) != len(chars): sys.exit(f'{path}:{n}: {len(t)} cells for {len(chars)} glyphs {chars}')
        buf.append(t)
        if len(buf) == rows[1]:
            for i, c in enumerate(chars):
                g = [r[i] for r in buf]
                if len({len(r) for r in g}) != 1: sys.exit(f'{path}:{n}: ragged {c}: {g}')
                if set(''.join(g)) - set('#.'): sys.exit(f'{path}:{n}: bad char in {c}')
                cur[c] = {(x, rows[0] + y) for y, r in enumerate(g) for x, v in enumerate(r) if v == '#'}, len(g[0])
            chars = None
    return fonts

def contours(cells):
    """Trace the union of pixels into closed outlines (clockwise, y up)."""
    nxt = {}
    for x, y in cells:
        for side, a, b in (((x, y-1), (x, y), (x+1, y)), ((x+1, y), (x+1, y), (x+1, y+1)),
                           ((x, y+1), (x+1, y+1), (x, y+1)), ((x-1, y), (x, y+1), (x, y))):
            if side not in cells: nxt.setdefault(a, []).append(b)
    out = []
    while nxt:
        start = next(iter(nxt)); p, d, path = start, None, []
        while True:
            opts = nxt[p]
            # at a diagonal touch, turn right so the two pixels stay separate outlines
            q = opts[0] if len(opts) == 1 or d is None else next(o for o in opts if (o[0]-p[0], o[1]-p[1]) == (-d[1], d[0]))
            opts.remove(q)
            if not opts: del nxt[p]
            nd = (q[0]-p[0], q[1]-p[1])
            if nd != d: path.append(p)
            p, d = q, nd
            if p == start: break
        if len(path) > 2 and (path[0][0]-path[-1][0], path[0][1]-path[-1][1]) and \
           ((path[1][0] == path[0][0] == path[-1][0]) or (path[1][1] == path[0][1] == path[-1][1])): path = path[1:]
        out.append(path)
    return out

def smear(cells, dx=1, dy=0):
    return {(x+i, y-j) for x, y in cells for i in range(dx+1) for j in range(dy+1)}

def widen(cells, cols):
    """Bold for letters whose 1px gaps would close: double the stem columns instead."""
    out = set()
    for x, y in cells:
        nx = x + sum(c < x for c in cols); out.add((nx, y))
        if x in cols: out.add((nx+1, y))
    return out


FIX = {
 'log': {
  'A': '.###. #...# #...# ##### #...# #...# #...#', 'C': '.###. #...# #.... #.... #.... #...# .###.',
  'G': '.###. #...# #.... #..## #...# #...# .###.', 'O': '.####. #....# #....# #....# #....# #....# .####.',
  'Q': '.####. #....# #....# #....# #.##.# #...#. .###.#', 'S': '.#### #.... #.... .###. ....# ....# ####.',
  'U': '#...# #...# #...# #...# #...# #...# .###.', 'o': '. . .###. #...# #...# #...# .###.',
  'e': '. . .###. #...# ##### #.... .###.', 'g': '. . .#### #...# #...# #...# .#### ....# .###.',
  'y': '. . #...# #...# #...# #...# .#### ....# .###.'},
 'gauge': {
  '6': '##### #.... #.... ##### #...# #...# #####', '9': '##### #...# #...# ##### ....# ....# #####',
  '1': '..#.. .##.. #.#.. ..#.. ..#.. ..#.. #####', 'l': '.##.. ..#.. ..#.. ..#.. ..#.. ..#.. ..###'},
}
BOLD_GAUGE = {
  'M': '##..## ###### ###### ##..## ##..## ##..## ##..##', 'W': '##..## ##..## ##..## ##..## ###### ###### ##..##',
  'N': '##..## ###.## ###.## ###### ##.### ##.### ##..##',
  'm': '. . ###### #.##.# #.##.# #.##.# #.##.#', 'w': '. . #.##.# #.##.# #.##.# ###### .#..#.'}
HEAVY = {'=': '. . #### #### . #### ####'}
def bits(t):
    r = t.split(); w = max(map(len, r))
    return {(x, y) for y, l in enumerate(r) for x, v in enumerate(l) if v == '#'}, w

NAMES = {' ': 'space', '\u00a0': 'nbspace'}
def build(family, glyphs, cap, xh, bold=False, mono=0, space=3, gap=1, lower_is_caps=False, italic_angle=0):
    g = dict(glyphs)
    if lower_is_caps:
        for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ': g[c.lower()] = g[c]
    cmap, order, pens, adv = {}, ['.notdef'], {}, {}
    def draw(name, cells, width, off=0):
        pen = TTGlyphPen(None)
        for c in contours(cells):
            pts = [((x+off)*PX, (cap-y)*PX) for x, y in c]
            pen.moveTo(pts[0]); [pen.lineTo(p) for p in pts[1:]]; pen.closePath()
        pens[name] = pen.glyph(); adv[name] = int(width*PX)
    draw('.notdef', {(x, y) for x in range(5) for y in range(cap) if x in (0, 4) or y in (0, cap-1)}, 6)
    for ch, w in ((' ', mono or space), ('\u00a0', mono or space)):
        order.append(NAMES[ch]); cmap[ord(ch)] = NAMES[ch]; draw(NAMES[ch], set(), w)
    for ch, (cells, w) in g.items():
        name = f'u{ord(ch):04X}'; order.append(name); cmap[ord(ch)] = name
        if mono:
            draw(name, cells, mono, off=(mono-1-w)//2 if w < mono-1 else 0)
        else: draw(name, cells, w + gap)
    italic = italic_angle != 0
    style = ' '.join(filter(None, ('Bold' if bold else '', 'Italic' if italic else ''))) or 'Regular'
    fb = FontBuilder(EM, isTTF=True)
    fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap); fb.setupGlyf(pens)
    glyf = fb.font['glyf']
    fb.setupHorizontalMetrics({n: (adv[n], getattr(glyf[n], 'xMin', 0) or 0) for n in order})
    asc, desc = 12*PX, 4*PX
    fb.setupHorizontalHeader(ascent=asc, descent=-desc)
    fb.setupNameTable({'familyName': family, 'styleName': style, 'uniqueFontIdentifier': f'{family} {style} 1.0',
        'fullName': f'{family} {style}', 'psName': f"{family.replace(' ', '')}-{style.replace(' ', '')}", 'version': 'Version 1.100',
        'description': 'Bitmap face drawn for Sky Sight. 16 pixels per em: set at 16, 24, 32 or 48 px.'})
    top = max(getattr(glyf[n], 'yMax', 0) or 0 for n in order)
    low = -min(getattr(glyf[n], 'yMin', 0) or 0 for n in order)
    fb.setupOS2(version=4, sTypoAscender=asc, sTypoDescender=-desc, sTypoLineGap=0, usWinAscent=max(asc, top), usWinDescent=max(desc, low),
        sCapHeight=cap*PX, sxHeight=xh*PX, usWeightClass=700 if bold else 400, fsSelection=(0x20 if bold else 0 if italic else 0x40) | (0x01 if italic else 0) | 0x80)
    fb.setupPost(isFixedPitch=1 if mono else 0, italicAngle=italic_angle)
    fb.font['head'].macStyle = (1 if bold else 0) | (2 if italic else 0)
    if italic: fb.font['hhea'].caretSlopeRise, fb.font['hhea'].caretSlopeRun = 3, 1
    os.makedirs(f'{HERE}/out', exist_ok=True)
    base = f"{HERE}/out/{family.replace(' ', '')}-{style.replace(' ', '')}"
    fb.save(base + '.ttf')
    f = TTFont(base + '.ttf'); f.flavor = 'woff2'; f.save(base + '.woff2')
    print(f'{family} {style}: {len(cmap)} characters, {os.path.getsize(base+".woff2")} bytes')

if __name__ == '__main__':
    body, head = load(f'{HERE}/body.txt'), load(f'{HERE}/head.txt')
    P = body['punct']
    for key, family, mono in (('log', 'Sky Log', 0), ('gauge', 'Sky Gauge', 6), ('almanac', 'Sky Almanac', 0)):
        g = {**P, **body[key]}
        g.update({c: bits(t) for c, t in FIX.get(key, {}).items()})
        if key == 'log': g.update(extra.log_extras(g))
        if mono:  # fit the wide marks into the 5px cell
            g['—'] = ({(x, 4) for x in range(5)}, 5); g['–'] = ({(x, 4) for x in range(5)}, 5)
            g['✓'] = ({(4, 1), (3, 2), (4, 2), (2, 3), (3, 3), (0, 3), (1, 4), (2, 4), (0, 4), (1, 5)}, 5)
        build(family, g, 7, 5, mono=mono, space=3 if key == 'log' else 4)
        stems = {'M': (0, 2, 4), 'W': (0, 2, 4), 'm': (0, 2, 4), 'w': (0, 2, 4)}
        if key == 'almanac': stems = {'M': (1, 3, 5), 'W': (1, 3, 5), 'w': (1, 3, 5), 'm': (1, 4, 7)}
        keep = set('%#@&$*…©®™€§¶«»≈¹²³ªº¦')
        b = {}
        for c, (cells, w) in g.items():
            if c in keep: b[c] = cells, w
            elif c in stems and not mono: b[c] = widen(cells, stems[c]), w + len(stems[c])
            elif c in stems: b[c] = cells | {(x+1, y) for x, y in cells if x == 0} | {(5, y) for x, y in cells if x == 4}, 6
            else: b[c] = smear(cells), w + 1
        if mono: b.update({c: bits(t) for c, t in BOLD_GAUGE.items()})
        build(family, b, 7, 5, bold=True, mono=mono and mono + 1, space=3 if key == 'log' else 4)
    for key, family, cap, gap, space in (('billow', 'Sky Billow', 7, 1, 5), ('anvil', 'Sky Anvil', 10, 1, 4), ('vane', 'Sky Vane', 9, 2, 5)):
        g, drop = {}, cap - 7
        for c, (cells, w) in P.items():
            if key == 'vane': g[c] = {(x, y+drop) for x, y in cells}, w
            else: g[c] = {(x, y+drop) for x, y in smear(cells, 1, 1)}, w + 1
        if key != 'vane':  # heavier quotes and marks sit at cap height, not one above it
            for c in '\'"‘’“”°*^`': g[c] = {(x, y - drop + 1) for x, y in g[c][0]}, g[c][1]
        else:
            for c in '\'"‘’“”°*^`': g[c] = {(x, y - drop) for x, y in g[c][0]}, g[c][1]
        if key != 'vane':
            one = g['‘'], g['’'], g["'"]
            for c, (q, w) in zip('“”"', one): g[c] = q | {(x + w + 1, y) for x, y in q}, 2*w + 1
            q, w = bits(HEAVY['=']); g['='] = {(x, y + drop) for x, y in q}, w
            for c in '@$': g[c] = {(x, y + drop) for x, y in P[c][0]}, P[c][1]
        g.update(head[key])
        if key == 'anvil':
            g.update(extra.anvil_extras(g, lambda cw: ({(x, y + drop) for x, y in smear(cw[0], 1, 1)}, cw[1] + 1)))
        build(family, g, cap, cap, gap=gap, space=space, lower_is_caps=True)
