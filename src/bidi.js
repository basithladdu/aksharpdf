// Right-to-left layout: the Unicode Bidirectional Algorithm (UAX #9), with the rules from bidi-js.
import bidiFactory from "bidi-js";

const bidi = bidiFactory();
const CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
// Everything that can give a line an odd level: right-to-left blocks and bidi controls.
const RTL =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u200F\u202A-\u202E\u2066-\u2069\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
// White space and invisible formatting; the no-break spaces are not white space in UAX #9.
const HIDDEN = /[^\S\u00A0\u202F\uFEFF]|[\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069]/;

const hasBidi = (text) => RTL.test(text);
export const withoutControls = (text) => text.replace(CONTROLS, "");

/** Right-to-left text as it looks from left to right. */
export const asSeen = (text) =>
  [...withoutControls(text)].reverse().map((char) => bidi.getMirroredCharacter(char) ?? char).join("");

/** bidi-js types single UTF-16 units. Stand-ins of the same bidi class carry the astral ones. */
const standIn = (text) =>
  text.replace(/[\u{10000}-\u{10FFFF}]/gu, (char) => {
    const code = char.codePointAt(0);
    const rtl = (code >= 0x10800 && code < 0x11000) || (code >= 0x1e800 && code < 0x1f000);
    let unit = "\u2022"; // ON: emoji and other symbols
    if (/\p{M}/u.test(char)) unit = /\p{Mn}/u.test(char) ? "\u0300" : "a";
    else if ((code >= 0x10d30 && code <= 0x10d39) || (code >= 0x10e60 && code <= 0x10e7e)) unit = "\u0660"; // AN
    else if (rtl && /[\p{Script=Arabic}\p{Script=Hanifi_Rohingya}\p{Script=Sogdian}]/u.test(char)) unit = "\u0627"; // AL
    else if (rtl) unit = "\u05D0"; // R
    else if (/[\p{L}\p{N}]/u.test(char)) unit = "a";
    return unit + unit;
  });

function analyse(text) {
  const { levels, paragraphs } = bidi.getEmbeddingLevels(standIn(text));
  return { levels, base: paragraphs[0]?.level ?? 0 };
}

/** Rule L1 for one line: white space at its end has the paragraph's level. */
function lineLevels({ levels, base }, text, start, end) {
  const out = [...levels.subarray(start, end)];
  for (let i = end - 1; i >= start && HIDDEN.test(text[i]); i--) out[i - start] = base;
  return out;
}

/** Rule L2 on runs of one level: [{ start, end, level }], left to right as they appear. */
function visualRuns(levels) {
  const runs = [];
  levels.forEach((level, i) => {
    if (runs.at(-1)?.level === level) runs.at(-1).end = i + 1;
    else runs.push({ start: i, end: i + 1, level });
  });
  for (let level = Math.max(0, ...levels); level > 0; level--) {
    for (let i = 0; i < runs.length; i++) {
      let j = i;
      while (j < runs.length && runs[j].level >= level) j++;
      if (j > i) runs.splice(i, j - i, ...runs.slice(i, j).reverse());
      i = j;
    }
  }
  return runs;
}

/** The runs of one line, left to right as they appear: [{ text, start, rtl }]. */
export function bidiRuns(line) {
  if (!hasBidi(line)) return [{ text: line, start: 0, rtl: false }];
  return visualRuns(lineLevels(analyse(line), line, 0, line.length)).map(({ start, end, level }) => ({
    text: line.slice(start, end),
    start,
    rtl: level % 2 === 1,
  }));
}

/** Order and direction of the visible characters, to compare two layouts. */
function signature(text, levels) {
  const index = [];
  let n = 0;
  for (let i = 0; i < text.length; i++) index.push(text[i].match(CONTROLS) ? null : n++);
  return visualRuns(levels)
    .flatMap(({ start, end, level }) => {
      const part = index.slice(start, end).filter((i) => i !== null);
      return (level % 2 ? part.reverse() : part).map((i) => `${i}${level % 2 ? "r" : "l"}`);
    })
    .join();
}

/** The line with overrides that give each character its level, two higher than in the paragraph. */
function pin(text, levels, base) {
  let out = base % 2 ? "\u200F" : "\u200E";
  let depth = base - 1;
  [...levels, base - 1].forEach((level, i) => {
    for (; depth > level; depth--) out += "\u202C";
    while (depth < level) out += ++depth % 2 ? "\u202E" : "\u202D";
    // A control in the text becomes a mark: it may separate two runs of a higher level.
    out += text[i]?.replace(CONTROLS, "\u200E") ?? "";
  });
  return out;
}

/**
 * Lines are laid out one by one, but bidi levels come from the whole paragraph. Where a line alone
 * would come out in another order, add invisible controls that keep the paragraph's order.
 */
export function keepBidiOrder(paragraph, lines) {
  if (!hasBidi(paragraph)) return lines;
  const whole = analyse(paragraph);
  let from = 0;
  return lines.map((line) => {
    const start = paragraph.indexOf(line, from);
    from = start + line.length;
    const levels = lineLevels(whole, paragraph, start, from);
    const wanted = signature(line, levels);
    const same = (text) =>
      signature(text, lineLevels(analyse(text), text, 0, text.length)) === wanted;
    const mark = whole.base % 2 ? "\u200F" : "\u200E";
    return [line, mark + line].find(same) ?? pin(line, levels, whole.base);
  });
}
