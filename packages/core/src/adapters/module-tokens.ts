export type Token =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "punct"; readonly value: string };

const PUNCT = new Set(["{", "}", "[", "]", "(", ")", ":", ",", ";"]);

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'",
  "\\": "\\",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

const readEscape = (
  source: string,
  index: number
): { readonly next: number; readonly text: string } | null => {
  const ch = source[index];
  if (ch === undefined) {
    return null;
  }
  const simple = SIMPLE_ESCAPES[ch];
  if (simple !== undefined) {
    return { next: index + 1, text: simple };
  }
  if (ch === "0") {
    const after = source[index + 1];
    return after !== undefined && /[0-9]/u.test(after)
      ? null
      : { next: index + 1, text: "\0" };
  }
  if (ch === "x") {
    const hex = source.slice(index + 1, index + 3);
    if (!/^[0-9a-fA-F]{2}$/u.test(hex)) {
      return null;
    }
    return {
      next: index + 3,
      text: String.fromCodePoint(Number.parseInt(hex, 16)),
    };
  }
  if (ch === "u") {
    if (source[index + 1] === "{") {
      const close = source.indexOf("}", index + 2);
      if (close === -1) {
        return null;
      }
      const hex = source.slice(index + 2, close);
      if (!/^[0-9a-fA-F]+$/u.test(hex)) {
        return null;
      }
      const code = Number.parseInt(hex, 16);
      if (code > 0x10_ff_ff) {
        return null;
      }
      return { next: close + 1, text: String.fromCodePoint(code) };
    }
    const hex = source.slice(index + 1, index + 5);
    if (!/^[0-9a-fA-F]{4}$/u.test(hex)) {
      return null;
    }
    return {
      next: index + 5,
      text: String.fromCodePoint(Number.parseInt(hex, 16)),
    };
  }
  return null;
};

const readString = (
  source: string,
  start: number
): { readonly next: number; readonly value: string } | null => {
  const quote = source[start];
  let end = start + 1;
  let text = "";
  while (end < source.length && source[end] !== quote) {
    const ch = source[end];
    if (ch === "\n" || ch === "\r") {
      return null;
    }
    if (ch === "\\") {
      const decoded = readEscape(source, end + 1);
      if (decoded === null) {
        return null;
      }
      text += decoded.text;
      end = decoded.next;
    } else {
      text += ch ?? "";
      end += 1;
    }
  }
  return source[end] === quote ? { next: end + 1, value: text } : null;
};

const skipTrivia = (
  source: string,
  start: number,
  comments: string[]
): number | null => {
  let index = start;
  while (index < source.length) {
    const ch = source[index] ?? "";
    if (/\s/u.test(ch)) {
      index += 1;
    } else if (ch === "/" && source[index + 1] === "/") {
      const nl = source.indexOf("\n", index);
      const end = nl === -1 ? source.length : nl;
      comments.push(source.slice(index, end).trim());
      index = nl === -1 ? source.length : nl + 1;
    } else if (ch === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      if (end === -1) {
        return null;
      }
      comments.push(source.slice(index, end + 2).trim());
      index = end + 2;
    } else {
      return index;
    }
  }
  return index;
};

const readToken = (
  source: string,
  index: number
): { readonly next: number; readonly token: Token } | null => {
  const ch = source[index] ?? "";
  if (source.slice(index, index + 3) === "...") {
    return { next: index + 3, token: { kind: "punct", value: "..." } };
  }
  if (PUNCT.has(ch)) {
    return { next: index + 1, token: { kind: "punct", value: ch } };
  }
  if (ch === '"' || ch === "'") {
    const str = readString(source, index);
    return str === null
      ? null
      : { next: str.next, token: { kind: "string", value: str.value } };
  }
  const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/u.exec(source.slice(index));
  if (numMatch !== null) {
    return {
      next: index + numMatch[0].length,
      token: { kind: "number", value: Number(numMatch[0]) },
    };
  }
  const idMatch = /^[A-Za-z_$][A-Za-z0-9_$]*/u.exec(source.slice(index));
  if (idMatch !== null) {
    return {
      next: index + idMatch[0].length,
      token: { kind: "ident", value: idMatch[0] },
    };
  }
  return null;
};

/** Tokenizes a static TypeScript config module and records any comments. */
export const tokenizeModule = (
  source: string
): {
  readonly comments: readonly string[];
  readonly tokens: readonly Token[];
} | null => {
  const tokens: Token[] = [];
  const comments: string[] = [];
  let index = 0;
  while (index < source.length) {
    const next = skipTrivia(source, index, comments);
    if (next === null) {
      return null;
    }
    if (next >= source.length) {
      return { comments, tokens };
    }
    const read = readToken(source, next);
    if (read === null) {
      return null;
    }
    tokens.push(read.token);
    index = read.next;
  }
  return { comments, tokens };
};
