export const spliceText = (content: string, start: number, end: number, replacement: string) =>
  `${content.slice(0, start)}${replacement}${content.slice(end)}`;

export const lineStartAt = (content: string, position: number) =>
  content.lastIndexOf("\n", Math.max(0, position - 1)) + 1;

export const lineEndAt = (content: string, position: number) => {
  const end = content.indexOf("\n", position);
  return end < 0 ? content.length : end + 1;
};

export interface BracketedList {
  close: number;
  last: { start: number; end: number };
  hasTrailingComma: boolean;
}

export const appendToList = (content: string, { close, last, hasTrailingComma }: BracketedList, element: string) => {
  const nextLine = lineEndAt(content, last.end);
  if (nextLine > close) return spliceText(content, last.end, last.end, `, ${element}`);
  const added = spliceText(content, nextLine, nextLine, `${lineIndentAt(content, last.start)}${element},\n`);
  return hasTrailingComma ? added : spliceText(added, last.end, last.end, ",");
};

export const startsItsLine = (content: string, position: number) =>
  !content.slice(lineStartAt(content, position), position).trim();

export const lineIndentAt = (content: string, position: number) =>
  /^[ \t]*/.exec(content.slice(lineStartAt(content, position)))?.[0] ?? "";
