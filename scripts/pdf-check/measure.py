# Změří PDF: rozměr stránky, počet stran a rozsah obsahu (nebílé body).
# pip install pymupdf; python measure.py <složka s PDF>
import sys
from pathlib import Path

import fitz

A4 = (595, 842)
# název -> (rozměr papíru, počet stran nebo None, očekávaný rozsah obsahu první strany)
INVOICE = (42, 42, 553, 811)  # okraje předlohy 56/56/40 px × 595/794
EXPECT = {
    "faktura": (A4, 3, INVOICE),
    "faktura-bez-prilohy": (A4, 1, INVOICE),
    "stary-zpusob": (A4, None, tuple(v * 0.8 for v in INVOICE)),
    "vykaz-zakazka": (A4, None, (28, None, 567, None)),
    "vykaz-tankovani": ((842, 595), None, (40, None, 802, None)),
}


def content(page):
    z = 4
    p = page.get_pixmap(matrix=fitz.Matrix(z, z), colorspace=fitz.csGRAY, alpha=False)
    rows = [p.samples[y * p.stride : y * p.stride + p.width] for y in range(p.height)]
    dark = lambda b: b < 245
    ys = [y for y, r in enumerate(rows) if min(r) < 245]
    if not ys:
        return (0, 0, 0, 0)
    x0 = min(next(i for i, b in enumerate(rows[y]) if dark(b)) for y in ys)
    x1 = max(p.width - 1 - next(i for i, b in enumerate(reversed(rows[y])) if dark(b)) for y in ys)
    return tuple(round(v / z, 1) for v in (x0, ys[0], x1, ys[-1]))


bad = 0
for name, (size, pages, box) in EXPECT.items():
    doc = fitz.open(Path(sys.argv[1]) / f"{name}.pdf")
    got = (round(doc[0].rect.width), round(doc[0].rect.height))
    real = content(doc[0])
    ok = got == size and (pages is None or len(doc) == pages) and all(e is None or abs(e - r) <= 6 for e, r in zip(box, real))
    bad += not ok
    print(f"{'OK  ' if ok else 'FAIL'} {name}: papír {got[0]}×{got[1]} b., stran {len(doc)}, obsah {real} (čekám {tuple(None if b is None else round(b) for b in box)})")
sys.exit(1 if bad else 0)
