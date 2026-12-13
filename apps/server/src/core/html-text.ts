// A page or a mail's HTML as its text: what Life reads of HTML mail (`sources/mail/mail.ts`) and of a page an agent fetches
// (`agent-service/runtimes/web-fetch.ts`). ponytail: tags and entities only, no Markdown structure.

const MAX_UNICODE_CODE_POINT = 1_114_111;

const ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

const LATIN_ENTITIES: Record<string, string> = Object.fromEntries([
  ["Agrave", "À"],
  ["Ccedil", "Ç"],
  ["Eacute", "É"],
  ["Ecirc", "Ê"],
  ["Egrave", "È"],
  ["acirc", "â"],
  ["agrave", "à"],
  ["ccedil", "ç"],
  ["eacute", "é"],
  ["ecirc", "ê"],
  ["egrave", "è"],
  ["euml", "ë"],
  ["euro", "€"],
  ["icirc", "î"],
  ["iuml", "ï"],
  ["laquo", "«"],
  ["ldquo", '"'],
  ["lsquo", "'"],
  ["mdash", "—"],
  ["ndash", "–"],
  ["ocirc", "ô"],
  ["ouml", "ö"],
  ["raquo", "»"],
  ["rdquo", '"'],
  ["rsquo", "'"],
  ["ucirc", "û"],
  ["ugrave", "ù"],
  ["uuml", "ü"],
]);

/** `html`'s text: comments, styles, scripts and the head dropped, block ends as line breaks, tags removed, entities read. */
export const htmlTextOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/giu, " ")
    .replace(
      /<(br|\/p|\/div|\/tr|\/li|\/h\d)(?:[^>"']|"[^"]*"|'[^']*')*>/giu,
      "\n"
    )
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')+>/gu, " ")
    .replace(/&#(x?)([0-9a-f]+);/gi, (entity, x: string, n: string) => {
      const code = Number.parseInt(n, x ? 16 : 10);
      return Number.isInteger(code) &&
        code >= 0 &&
        code <= MAX_UNICODE_CODE_POINT
        ? String.fromCodePoint(code)
        : entity;
    })
    .replace(
      /&(\w+);/g,
      (m, name: string) =>
        ENTITIES[name.toLowerCase()] ??
        LATIN_ENTITIES[name] ??
        LATIN_ENTITIES[name.toLowerCase()] ??
        m
    );
