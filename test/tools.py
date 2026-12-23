"""Independent PDF readers for the tests: MuPDF and PDFium. Prints JSON."""
import html
import json
import re
import sys

import pymupdf
from PIL import Image, ImageChops, ImageFilter

DPI = 200


def text(engine, path, password):
    if engine == "mupdf":
        doc = pymupdf.open(path)
        if doc.needs_pass and not doc.authenticate(password):
            raise SystemExit("wrong password")
        return "\n".join(page.get_text() for page in doc)
    import pypdfium2

    doc = pypdfium2.PdfDocument(path, password=password or None)
    return "\n".join(page.get_textpage().get_text_bounded() for page in doc)


def ink(page, clip=None):
    """Grey image of a page or a part of it, cropped to its ink."""
    pix = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csGRAY, clip=clip)
    image = Image.frombytes("L", (pix.width, pix.height), pix.samples)
    box = ImageChops.invert(image).getbbox()
    if not box:
        raise SystemExit("blank page")
    return image.crop(box)


def reference(fonts, string, size):
    """The same line laid out by MuPDF's HTML engine, which has its own HarfBuzz."""
    doc = pymupdf.open()
    page = doc.new_page(width=560, height=120)
    archive, css = pymupdf.Archive(), ""
    for i, font in enumerate(fonts):
        archive.add(open(font, "rb").read(), f"f{i}.ttf")
        css += f"@font-face{{font-family:f{i};src:url(f{i}.ttf)}}"
    css += f"p{{font-family:f0;font-size:{size}px;margin:0}} span{{font-family:f1}}"
    # MuPDF ignores a list of families, so name the second font for each word with Latin letters.
    body = html.escape(string)
    if len(fonts) > 1:
        body = re.sub(r"\d*[A-Za-z][!-~]*", r"<span>\g<0></span>", body)
    _, scale = page.insert_htmlbox(
        pymupdf.Rect(10, 10, 550, 110), f"<p>{body}</p>", css=css, archive=archive
    )
    assert scale == 1
    return page


def mismatch(a, b):
    """Share of ink pixels that have no ink within one pixel in the other image."""
    width, height = max(a.width, b.width), max(a.height, b.height)
    masks = []
    for image in (a, b):
        canvas = Image.new("L", (width + 4, height + 4), 255)
        canvas.paste(image, (2, 2))
        masks.append(canvas.point(lambda v: 255 if v < 128 else 0))
    wrong = 0
    for one, two in (masks, masks[::-1]):
        near = two.filter(ImageFilter.MaxFilter(3))
        wrong += ImageChops.subtract(one, near).histogram()[255]
    return wrong / sum(mask.histogram()[255] for mask in masks)


def compare(path, font, string, size):
    """Page 1, which holds one line, against the reference."""
    return {"mismatch": mismatch(ink(pymupdf.open(path)[0]), ink(reference([font], string, float(size))))}


def lines(path, listing):
    """Lines of text on any page: [{page, box, fonts, text, size}] in a JSON file."""
    doc, out = pymupdf.open(path), []
    for item in json.load(open(listing, encoding="utf8")):
        drawn = ink(doc[item["page"] - 1], pymupdf.Rect(item["box"]))
        out.append(mismatch(drawn, ink(reference(item["fonts"], item["text"], item["size"]))))
    return out


def fonts(path):
    """Embedded font names and the glyphs with outlines in each."""
    import io

    from fontTools.ttLib import TTFont

    doc, found = pymupdf.open(path), {}
    for page in doc:
        for xref, ext, _, name, *_ in page.get_fonts():
            if ext != "ttf":
                continue
            font = TTFont(io.BytesIO(doc.extract_font(xref)[3]))
            order = font.getGlyphOrder()
            found[name.split("+")[-1]] = [
                i for i, g in enumerate(order) if font["glyf"][g].numberOfContours != 0
            ]
    return found


def spans(path):
    """Position, size, colour and text of every span, per page."""
    out = []
    for page in pymupdf.open(path):
        rows = []
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for s in line["spans"]:
                    rows.append({k: s[k] for k in ("text", "size", "color", "origin", "bbox", "font")})
        out.append(rows)
    return out


def inkbox(path):
    """Ink box of page 1 in points, and its darkest colour."""
    pix = pymupdf.open(path)[0].get_pixmap(dpi=288)
    image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    box = ImageChops.invert(image).getbbox()
    colors = sorted(image.getcolors(1 << 24), reverse=True)
    return {"box": [v / 4 for v in box], "color": next(c for _, c in colors if c != (255, 255, 255))}


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    print(json.dumps(globals()[command](*args), ensure_ascii=False))
