# aksharpdf

jsPDF breaks Hindi, Telugu, Urdu and many other languages. Letters that should join stay apart, and vowel
signs land in the wrong place ([issue 2778](https://github.com/parallax/jsPDF/issues/2778), open since 2020).

aksharpdf fixes this inside your existing jsPDF code. It shapes the text with
[HarfBuzz](https://github.com/harfbuzz/harfbuzzjs) before drawing it. The text stays real text, so people can
select, copy and search it. It covers all 22 scheduled Indian languages and about 30 others.

**[Try it with your own words](https://aksharpdf.basithladoo.workers.dev/)**. The page makes one PDF with plain jsPDF and one with
aksharpdf, side by side, as you type.

I made it because I was turning Telugu pages into images to get them into a PDF.

![The same words before and after](docs/before-after.png)

![More languages, before and after](docs/more-languages.png)

This is version 0.1.0. No native speaker has checked most of the languages yet. If a word looks wrong in
yours, please open an issue with the word and the font.

If you can print from a browser instead, that also shapes text correctly and you do not need this. For plain
Arabic, jsPDF's own support already works well.

## Install

It is not on npm yet. Install it from GitHub:

```sh
npm install jspdf github:basithladdu/aksharpdf
```

## Use

```js
import { jsPDF } from "jspdf";
import { addShapedFont, drawShapedText, setShapedFallbacks } from "aksharpdf";

const doc = new jsPDF();
addShapedFont(doc, "Telugu", "normal", teluguTtfBytes); // ArrayBuffer or typed array
addShapedFont(doc, "Latin", "normal", latinTtfBytes);
setShapedFallbacks(doc, ["Latin"]); // for letters that the Telugu font lacks

doc.setFont("Telugu", "normal").setFontSize(16).setTextColor("#003366");
drawShapedText(doc, "పేరు: Name (Form A)", 20, 30);
drawShapedText(doc, longText, 105, 45, { maxWidth: 170, align: "center" });
doc.save("form.pdf");
```

| Function | Result |
| --- | --- |
| `addShapedFont(doc, name, style, data)` | Registers a `.ttf` font. It also works with `doc.text`. |
| `setShapedFallbacks(doc, names)` | Fonts to try, in order, for characters that the current font lacks. |
| `drawShapedText(doc, text, x, y, { maxWidth, align, angle })` | Draws text. The options mean what they mean in `doc.text`; `angle` turns every line around `x`, `y`. |
| `getShapedTextWidth(doc, text)` | Width in document units. |
| `splitShapedText(doc, text, maxWidth)` | The wrapped lines. |
| `enableShapedText(doc)` | Makes `doc.text` and plugins shape text too; see Tables. |
| `install(jsPDF)` | Adds these as methods to documents created later; drawing is `doc.shapedText(...)`. |

Font, size, colour, line height, character spacing, unit, page and the advanced API all come from
the jsPDF document. Compressed and password-protected output work.

This is an ES module that loads WebAssembly with top-level `await`. From CommonJS, use
`await import("aksharpdf")`. In a browser build, serve `harfbuzzjs/dist/harfbuzz.wasm` next to the
bundle, where `harfbuzzjs` looks for it. `npm run size` prints the size added to an app that already has
jsPDF: 509 kB, or 206 kB with gzip (the WASM file is 444 kB, 181 kB with gzip). Fonts are extra.

## Tables and other plugins

```js
import autoTable from "jspdf-autotable";

enableShapedText(doc);
doc.setLineHeightFactor(1.6); // Telugu and Hindi need more room than jsPDF's 1.15
autoTable(doc, {
  styles: { font: "Telugu", fontStyle: "normal" },
  headStyles: { fontStyle: "normal" }, // or register a bold font under the style "bold"
  footStyles: { fontStyle: "normal" },
  columnStyles: { 1: { halign: "right" } },
  head: [["వివరాలు", "మొత్తం"]],
  body: [["విద్యార్థి ప్రశ్నపత్రం", "₹1,500"]],
});
```

For this one document, `enableShapedText` makes `doc.text`, `getTextWidth`, `getStringUnitWidth` and
`splitTextToSize` shape text, but only in fonts added with `addShapedFont`. With any other font the call
goes to jsPDF untouched, and the tests check that the output is the same byte for byte.

It is a switch on the document because the hooks of jspdf-autotable cannot do this. It works out column
widths by calling `doc.getTextWidth` after its last measuring hook, and overwrites what a hook has set.
All its measuring, wrapping and drawing goes through these methods, so other plugins that use them should
work too; only jspdf-autotable 5.0.9 is tested.

With the switch on, a word too wide for its cell is broken, as jsPDF does, but only where HarfBuzz says
that the letters keep their shapes.

jspdf-autotable starts its head and foot in bold. If no bold font is registered under that name, jsPDF falls
back to Times and the text is garbled, so set `fontStyle` as above.

## How it works

Each shaped cluster becomes one new composite glyph in the embedded subset, with HarfBuzz's exact
positions and width. The glyph's ToUnicode entry holds the full text of the cluster, and each word also
carries `/ActualText`. Readers therefore do not have to guess the order of overlapping glyphs.

## Limits

- Right-to-left lines (Arabic, Urdu, Persian, Hebrew and others) follow the Unicode Bidirectional Algorithm.
  The first strong letter sets the direction; start the text with U+200F or U+200E to choose it. `align` stays
  "left" unless you set it. `setR2L(true)` and character spacing throw an error.
- PDF readers guess the order of right-to-left text. Copied lines that mix it with numbers, brackets or English
  can come out in another order, and MuPDF can put a space before a letter with a vowel mark.
- `doc.text` and plugins draw unshaped text until you call `enableShapedText(doc)`.
- With that switch on, `doc.text` in a shaped font takes `maxWidth`, `align` and `angle` only. Other options,
  such as `baseline`, `justify` (also as a table's `halign`) and `renderingMode`, throw an error.
- In tables, `overflow: "ellipsize"` and `"hidden"` cut text by character code and can cut inside a
  conjunct. Use the default, `"linebreak"`.
- Lines break at spaces, newlines and zero-width spaces, after a Tibetan tsheg or an Ethiopic word space, and
  between Thai, Lao, Khmer and Burmese words. Those words come from the dictionaries behind
  `Intl.Segmenter`: results differ between engines, and names and rare spellings can break in a wrong place.
  Shan, Mon and Karen break only at spaces. Javanese and Tai Tham have no dictionary either. In `drawShapedText` and
  `splitShapedText`, a word wider than `maxWidth` stays whole and sticks out.
- Pages are not added for you.
- TrueType outlines only: no OTF/CFF, WOFF, WOFF2 or TTC. A variable font is used at its default instance.
- A character that no registered font covers throws an error.
- A copy can start or end only at a cluster, not inside one.
- It relies on jsPDF internals and is tested with jsPDF 4.2.1 only.

Tested scripts: Telugu, Devanagari (Hindi), Tamil, Bengali, Kannada, Malayalam, and Gujarati (text
extraction only), each with Noto Sans Regular. Latin is tested in mixed lines.

Also tested against MuPDF's layout, with real text that no native speaker has checked: Marathi, Nepali,
Konkani, Maithili, Dogri, Bodo, Sanskrit, Kashmiri and Sindhi (Devanagari), Assamese, Manipuri (Bengali and
Meetei Mayek), Odia, Punjabi (Gurmukhi), Santali, Chakma, Grantha, Sinhala, Burmese, Shan, Mon, Khmer, Thai,
Lao, Tibetan, Dzongkha, Javanese, Tai Tham, Tai Dam, Baybayin and Amharic. Xpdf's pdftotext 4.00 returns no
Chakma or Grantha text. Right to left, checked against MuPDF and Chrome: Urdu (Naskh and Nastaliq), Punjabi (Shahmukhi), Kashmiri,
Sindhi, Arabic, Persian, Pashto, Sorani Kurdish, Uyghur, Saraiki, Jawi, Hebrew, Yiddish, N'Ko, Syriac, Dhivehi
and Adlam. Mongolian joins correctly but is drawn along the line, not from top to bottom.

## Tests

```sh
npm ci --ignore-scripts
npm test             # all parts, in parallel
npm run test:table   # one part: unit, types, render, table, extract, browser, rtl or languages
```

The tests also need `pdftotext` on the PATH (or `PDFTOTEXT`), Python with `pymupdf`, `pypdfium2`,
`pillow` and `fonttools`, and Chrome (or `CHROME`; that one test is skipped without it). They compare
the drawing with MuPDF's own text layout, check that plain `doc.text` fails the same comparison, and
read the text back with MuPDF, PDFium, pdf.js and pdftotext. `npm run demo` redraws the first picture above, and
`npm run page` builds the live page into `demo/dist`.

## Licences

The code is MIT; see `LICENSE`. `harfbuzzjs` is MIT. The Noto fonts in `fonts/` are under the SIL Open
Font License 1.1 (`fonts/OFL.txt`); they are for the tests and are not part of the npm package. The OFL
allows embedding a font in a PDF. If you ship font files with your app, ship their licence too.
