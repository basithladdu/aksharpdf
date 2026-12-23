// Places where a line may break, besides spaces.

// ICU picks its dictionaries by script, so the locale does not matter.
const words = new Intl.Segmenter("th", { granularity: "word" });
// Scripts written without spaces between words, for which ICU has a dictionary.
const DICTIONARY = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// Letters of Shan, Mon, Karen and others. The Myanmar dictionary is Burmese and cuts their syllables.
const NOT_BURMESE = /[\u1022\u1028\u1033-\u1035\u1050-\u109F\uA9E0-\uA9FE\uAA60-\uAA7F]/;
// A part must start with a letter or digit, but not with a repetition or abbreviation sign, ...
const BAD_START = /^[^\p{L}\p{N}]|^[\u0E2F\u0E46\u0EAF\u0EC6\u17D7\u104C-\u104F]/u;
// ... nor be, or start with, the final consonant of the syllable before it.
const FINAL = /^[\u0E01-\u0E2E\u0E81-\u0EAE]$|^[\u1000-\u1021]\u103A/;
// The dictionary sometimes cuts a stack of consonants after its joining sign.
const STACK = /[\u1039\u17D2]$/;
// A line may break after a zero-width space, a Tibetan tsheg and an Ethiopic word space.
const UNIT = /[^\u200B\u0F0B\u1361]*[\u200B\u0F0B\u1361]+|[^\u200B\u0F0B\u1361]+/g;
const AFTER = /[\u200B\u0F0B\u1361]$/;

/** Split text without spaces into parts that a line may break between. */
function parts(text) {
  const out = [];
  for (const unit of text.match(UNIT)) {
    const useDictionary = DICTIONARY.test(unit) && !NOT_BURMESE.test(unit);
    const pieces = useDictionary ? [...words.segment(unit)].map(({ segment }) => segment) : [unit];
    pieces.forEach((piece, i) => {
      const before = out.at(-1) ?? "";
      const allowed =
        i === 0
          ? AFTER.test(before) && !/^[\p{P}\p{M}]/u.test(piece)
          : DICTIONARY.test(before.at(-1)) && !/\p{P}$/u.test(before) && !STACK.test(before) &&
            DICTIONARY.test(piece[0]) && !BAD_START.test(piece) && !FINAL.test(piece);
      if (!before || allowed) out.push(piece);
      else out[out.length - 1] += piece;
    });
  }
  return out;
}

/** The text as [match, spaces, part] triples. A line may break before each of them. */
export function* breakable(paragraph) {
  for (const [, spaces, word] of paragraph.matchAll(/( *)([^ ]+)/g)) {
    let lead = spaces;
    for (const part of parts(word)) {
      yield [lead + part, lead, part];
      lead = "";
    }
  }
}
