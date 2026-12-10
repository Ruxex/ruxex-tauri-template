export type FileMentionToken = {
  query: string;
  from: number;
  to: number;
};

export function getFileMentionTokenKey(token: FileMentionToken): string {
  return `${token.from}:${token.to}:${token.query}`;
}

export function getFileMentionInputAtCursor(text: string, cursor: number): FileMentionToken | null {
  const tokens = /@([^\s]*)/g;
  for (const match of text.matchAll(tokens)) {
    const from = match.index;
    const to = from + match[0].length;
    const startsAfterSpace = from === 0 || /\s/.test(text[from - 1] ?? "");
    if (startsAfterSpace && cursor > from && cursor <= to) {
      return { query: match[1] ?? "", from, to };
    }
  }
  return null;
}
