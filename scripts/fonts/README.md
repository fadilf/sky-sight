# Sky fonts

Sources for the app's bitmap typefaces. Sky Anvil is the heading face and Sky Log the body face, in regular and bold.

- `body.txt` and `head.txt` hold the base glyphs as `#`/`.` grids, 16 pixels per em.
- `extra.py` adds the extended set: accented Latin-1 and Latin Extended-A letters (built from drawn accent marks), plus extra symbols.
- `build.py` compiles them, plus four unused alternates (Sky Gauge, Sky Almanac, Sky Billow, Sky Vane), to TTF and WOFF2 in `out/`.

```sh
pip install fonttools brotli
python3 scripts/fonts/build.py
cp scripts/fonts/out/SkyAnvil-Regular.ttf scripts/fonts/out/SkyLog-Regular.ttf scripts/fonts/out/SkyLog-Bold.ttf assets/fonts/
```

The faces are crisp when one font pixel is a whole number of screen pixels: 16, 24 or 32 px, which is 10, 15 or 20 type units in app styles (see `TYPE_SCALE` in `src/theme/retro.ts`).
