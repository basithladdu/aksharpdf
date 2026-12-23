"""Batch checks for languages.test.mjs. Reads a JSON list from a file; prints JSON."""
import json
import os
import sys

import pymupdf

from tools import ink, mismatch


def reference(font, text, size, rtl):
    """The same line laid out by MuPDF's HTML engine, which has its own HarfBuzz and bidi code."""
    page = pymupdf.open().new_page(width=1600, height=200)
    folder, name = os.path.split(font)
    css = f"@font-face{{font-family:f;src:url({name})}} p{{font-family:f;font-size:{size}px;margin:0;padding:40px 0}}"
    text = text.replace("&", "&amp;").replace("<", "&lt;")
    _, scale = page.insert_htmlbox(
        pymupdf.Rect(10, 10, 1590, 190),
        f'<p dir="{"rtl" if rtl else "ltr"}">{text}</p>',
        css=css,
        archive=pymupdf.Archive(folder),
    )
    assert scale == 1
    return page


def compare(jobs):
    """[{ font, text, size, rtl, files: [pdf] }] -> [[share of wrong ink for each file]]"""
    out = []
    for job in jobs:
        page = reference(job["font"], job["text"], job["size"], job["rtl"])
        want = ink(page)
        row = []
        for path in job["files"]:
            try:
                row.append(mismatch(ink(pymupdf.open(path)[0]), want))
            except SystemExit:  # blank page
                row.append(1)
        out.append(row)
    return out


def pages(jobs):
    """[{ pdf, files }]: page n of pdf against page 1 of file n."""
    pdf = pymupdf.open(jobs[0]["pdf"])
    return [mismatch(ink(pymupdf.open(path)[0]), ink(pdf[n])) for n, path in enumerate(jobs[0]["files"])]


def text(jobs):
    return [pymupdf.open(path)[0].get_text() for path in jobs]


if __name__ == "__main__":
    print(json.dumps(globals()[sys.argv[1]](json.load(open(sys.argv[2], encoding="utf8"))), ensure_ascii=False))
