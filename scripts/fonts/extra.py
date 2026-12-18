"""Extended glyph set for Sky Log and Sky Anvil: Latin-1 and Latin Extended-A letters, built by placing
drawn accent marks on the base letters, plus extra punctuation, currency, maths and arrows."""
import unicodedata


def grid(rows, y0=0):
    """Rows of '#' and '.' to (cells, width). y0 is the row the first line sits on."""
    return {(x, y0 + y) for y, r in enumerate(rows) for x, v in enumerate(r) if v == '#'}, max(map(len, rows))


def g(spec, y0=0):
    return grid(spec.split(), y0)


# ---------- Sky Log (caps rows 0-6, x-height rows 2-6, baseline row 6, descenders rows 7-8) ----------

LOG_MARKS = {
    '0300': ['#.', '.#'], '0301': ['.#', '#.'], '0302': ['.#.', '#.#'], '0303': ['.##.#', '#..#.'],
    '0304': ['###'], '0306': ['#..#', '.##.'], '0307': ['#'], '0308': ['#.#'], '030A': ['.#.', '#.#', '.#.'],
    '030B': ['.#.#', '#.#.'], '030C': ['#.#', '.#.'],
    '0327': ['#.', '##'], '0326': ['.#', '#.'], '0328': ['#.', '.#'],
}
LOG_APOSTROPHE = ['#', '#']

LOG_LETTERS = {  # caps rows 0-6
    'Æ': '.###### #..#... #..#... ####### #..#... #..#... #..####',
    'Œ': '.###### #..#... #..#... #..#### #..#... #..#... .######',
    'Ø': '.####. #...## #..#.# #.#..# ##...# #....# .####.',
    'Þ': '#.... ####. #...# #...# ####. #.... #....',
    'Ð': '.####. .#...# .#...# ####.# .#...# .#...# .####.',
    'Đ': '.####. .#...# .#...# ####.# .#...# .#...# .####.',
    'Ł': '.#... .#... .#.#. .##.. ##... .#... .####',
}
LOG_LOWER = {  # rows 0-8
    'æ': '....... ....... .##.##. ...#..# .###### #..#... .##.###',
    'œ': '....... ....... .##.##. #..#..# #..#### #..#... .##.###',
    'ø': '..... ..... .#### #..## #.#.# ##..# ####.',
    'ß': '.##.. #..#. #..#. #.##. #...# #...# #.##.',
    'þ': '#.... #.... ####. #...# #...# #...# ####. #.... #....',
    'ð': '.#.#. ..##. .#..# .#### #...# #...# .###.',
    'ł': '.#. .#. .## ##. .#. .#. ..#',
    'đ': '...### ....#. .####. #...#. #...#. #...#. .####.',
}
LOG_SYMBOLS = {  # same rows as caps; descenders may use rows 7-8
    '¡': ('# . # # # # #', 0), '¿': ('..#.. ..... ..#.. .#... #.... #...# .###.', 0),
    '«': ('..#.# .#.#. #.#.. .#.#. ..#.#', 1), '»': ('#.#.. .#.#. ..#.# .#.#. #.#..', 1),
    '‹': ('..# .#. #.. .#. ..#', 1), '›': ('#.. .#. ..# .#. #..', 1),
    '§': ('.### #... .##. #..# .##. ...# ###.', 0),
    '¶': ('.#### ###.# ###.# .##.# ..#.# ..#.# ..#.#', 0),
    '©': ('.#####. #.....# #.###.# #.#...# #.###.# #.....# .#####.', 0),
    '®': ('.#####. #.....# #.##..# #.#.#.# #.##..# #.#.#.# .#####.', 0),
    '™': ('###.#...# .#..##.## .#..#.#.#', 0),
    '€': ('..#### .#.... ####.. .#.... ####.. .#.... ..####', 0),
    '£': ('..##. .#..# .#... ####. .#... .#... #####', 0),
    '¥': ('#...# .#.#. ..#.. ##### ..#.. ##### ..#..', 0),
    '¢': ('..#.. .#### #.#.. #.#.. #.#.. .#### ..#..', 0),
    '±': ('..#.. ..#.. ##### ..#.. ..#.. ..... #####', 0),
    '÷': ('..#.. ..... ##### ..... ..#..', 1),
    '≤': ('...# ..#. .#.. ..#. ...# .... ####', 0), '≥': ('#... .#.. ..#. .#.. #... .... ####', 0),
    '≠': ('....# ...#. ##### ..#.. ##### .#... #....', 0),
    '≈': ('.##.# #..#. ..... .##.# #..#.', 2),
    'µ': ('#...# #...# #...# #...# ####. #.... #....', 2),
    '¹': ('.#. ##. .#. .#. ###', 0), '²': ('##. ..# .#. #.. ###', 0), '³': ('##. ..# .#. ..# ##.', 0),
    'ª': ('##. ..# ### #.# ###', 0), 'º': ('.#. #.# .#. ... ###', 0),
    '•': ('## ##', 3), '†': ('..#.. ##### ..#.. ..#.. ..#.. ..#..', 0),
    '↑': ('..#.. .###. #.#.# ..#.. ..#.. ..#.. ..#..', 0), '↓': ('..#.. ..#.. ..#.. ..#.. #.#.# .###. ..#..', 0),
    '¬': ('##### ....#', 3), '¦': ('# # # . # # #', 0),
}
SPACING = {'´': '0301', '`': None, '¨': '0308', '¯': '0304', '¸': '0327', 'ˆ': '0302', 'ˇ': '030C', '˘': '0306',
           '˙': '0307', '˚': '030A', '˜': '0303', '˝': '030B', '˛': '0328'}
BELOW = {'0326', '0327', '0328'}

# ---------- Sky Anvil (caps rows 0-9, baseline row 9; caps-only face) ----------

ANVIL_MARKS = {
    '0300': ['##..', '.##.'], '0301': ['..##', '.##.'], '0302': ['.####.', '##..##'], '0303': ['.##..##', '##..##.'],
    '0304': ['######', '######'], '0306': ['#....#', '.####.'], '0307': ['##', '##'], '0308': ['##..##', '##..##'],
    '030A': ['.##.', '#..#', '.##.'], '030B': ['.##.##', '##.##.'], '030C': ['##..##', '.####.'],
    '0327': ['##.', '.##'], '0326': ['.##', '##.'], '0328': ['##..', '.###'],
}
ANVIL_APOSTROPHE = ['##', '##']
ANVIL_LETTERS = {
    'Æ': '.######## ######### ##..##... ##..##... ######### ######### ##..##... ##..##... ##..##### ##..#####',
    'Œ': '.######## ######### ##..##... ##..##... ##..##### ##..##### ##..##... ##..##... ######### .########',
    'Ø': '###### ###### ##..## ##.### ##.### ###.## ###.## ##..## ###### .####.',
    'Þ': '##.... ##.... #####. ###### ##..## ##..## ###### #####. ##.... ##....',
    'Ð': '.#####. .###### .##..## ####.## ####.## .##..## .##..## .##..## .###### .#####.',
    'Đ': '.#####. .###### .##..## ####.## ####.## .##..## .##..## .##..## .###### .#####.',
    'Ł': '.##.... .##.... .##.##. .####.. .###... ####... .##.... .##.... .###### .######',
    'ẞ': '#####. ###### ##..## ##.##. ##.##. ##..## ##..## ##..## ##.### ##.##.',
}
ANVIL_SYMBOLS = {  # heavy versions where thickening the Sky Log shape would close its gaps
    '«': ('...##.## ..##.##. .##.##.. ##.##... .##.##.. ..##.##. ...##.##', 2),
    '»': ('##.##... .##.##.. ..##.##. ...##.## ..##.##. .##.##.. ##.##...', 2),
    '‹': ('...## ..##. .##.. ##... .##.. ..##. ...##', 2), '›': ('##... .##.. ..##. ...## ..##. .##.. ##...', 2),
    '€': ('..##### .###### .##.... ######. .##.... ######. .##.... .##.... .###### ..#####', 0),
    '©': ('.########. ##......## ##.####.## ##.##...## ##.##...## ##.##...## ##.##...## ##.####.## ##......## .########.', 0),
    '®': ('.########. ##......## ##.###..## ##.##.#.## ##.###..## ##.##.#.## ##.##.#.## ##......## ##......## .########.', 0),
    '™': ('######.##...## ######.###.### ..##...####### ..##...##.#.##', 0),
    '§': ('.##### ##.... .####. ##..## .####. ....## #####.', 1),
    '¶': ('.###### ####.## ####.## .###.## ..##.## ..##.## ..##.## ..##.##', 1),
    '≈': ('.##..## ##..##. ....... .##..## ##..##.', 3),
    '¹': ('.##. ###. .##. .##. ####', 0), '²': ('###. ..## .##. ##.. ####', 0), '³': ('###. ..## .##. ..## ###.', 0),
    'ª': ('###. ..## #### ##.# ####', 0), 'º': ('.##. ##.# .##. .... ####', 0),
    '¥': ('##..## ##..## .####. ..##.. ###### ..##.. ###### ..##.. ..##.. ..##..', 0),
    '¢': ('...##. .##### ##.##. ##.##. ##.##. .##### ...##.', 2),
    '¦': ('## ## ## ## .. .. ## ## ## ##', 0),
}


def dotless(cells, top):
    return {(x, y) for x, y in cells if y >= top}


def compose(glyph, marks, apostrophe, letters, caps_only=False):
    """Add every Latin-1 / Extended-A letter that decomposes into a base letter plus one drawn mark."""
    base = dict(glyph)
    if 'i' in base and not caps_only: base['ı'] = dotless(base['i'][0], 2), base['i'][1]
    j_dotless = dotless(base['j'][0], 2) if 'j' in base and not caps_only else None
    out = {}
    codes = list(range(0xC0, 0x180)) + [0x218, 0x219, 0x21A, 0x21B]
    for cp in codes:
        ch = chr(cp)
        d = unicodedata.decomposition(ch)
        if not d or d.startswith('<'): continue
        b, m = d.split()
        bch, mark = chr(int(b, 16)), m.upper().zfill(4)
        if caps_only and bch.islower():
            continue
        if bch not in base or mark not in marks: continue
        cells, w = base[bch]
        mrow = marks[mark]
        if mark not in BELOW:
            if bch == 'i': cells = base['ı'][0]
            if bch == 'j' and j_dotless is not None: cells = j_dotless
        top = min(y for _, y in cells)
        bottom = max(y for _, y in cells)
        if mark == '030C' and bch in 'dltL' and not (caps_only and bch != 'L'):
            mc, mw = grid(apostrophe)
            ax = max([x for x, y in cells if y <= top + 1] or [0]) + 2
            out[ch] = cells | {(x + ax, y + top) for x, y in mc}, max(w, ax + mw)
            continue
        mc, mw = grid(mrow)
        mh = len(mrow)
        if mark in BELOW:
            mx = w - mw if mark == '0328' else (w - mw) // 2
            new = {(x + mx, y + bottom + 1) for x, y in mc}
        else:
            mx = (w - mw) // 2
            new = {(x + mx, y + top - 1 - mh) for x, y in mc}
        shift = -min(0, min(x for x, _ in new))
        cells = {(x + shift, y) for x, y in cells} | {(x + shift, y) for x, y in new}
        out[ch] = cells, max(w + shift, max(x for x, _ in cells) + 1)
    if caps_only:  # lowercase letters use the capital forms
        for cp in codes + [ord(c) for c in 'æœøþðđłß']:
            lo = chr(cp)
            up = 'ẞ' if lo == 'ß' else lo.upper()
            if lo.islower() and len(up) == 1 and (up in out or up in letters):
                out[lo] = out.get(up) or letters[up]
        out['ı'] = glyph['I']
    return out


def spacing_marks(marks, cap_bottom):
    out = {}
    for ch, code in SPACING.items():
        if code is None: continue
        rows = marks[code]
        y0 = cap_bottom + 1 if code in BELOW else 0
        out[ch] = grid(rows, y0)
    return out


def log_extras(glyph):
    out = {c: g(s) for c, s in LOG_LETTERS.items()}
    out.update({c: g(s) for c, s in LOG_LOWER.items()})
    out.update({c: g(s, y0) for c, (s, y0) in LOG_SYMBOLS.items()})
    out.update(spacing_marks(LOG_MARKS, 6))
    out['ı'] = dotless(glyph['i'][0], 2), glyph['i'][1]
    full = {**glyph, **out}
    out.update(compose(full, LOG_MARKS, LOG_APOSTROPHE, out))
    return out


def anvil_extras(glyph, thicken):
    """thicken: turns a Sky Log symbol into its Sky Anvil form (thicker and dropped to the cap line)."""
    out = {}
    for c, (s, y0) in LOG_SYMBOLS.items():
        out[c] = thicken(g(s, y0))
    out.update({c: g(s, y0) for c, (s, y0) in ANVIL_SYMBOLS.items()})
    out.update({c: g(s) for c, s in ANVIL_LETTERS.items()})
    out.update(spacing_marks(ANVIL_MARKS, 9))
    full = {**glyph, **out}
    out.update(compose(full, ANVIL_MARKS, ANVIL_APOSTROPHE, out, caps_only=True))
    return out
