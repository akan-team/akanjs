// The line format vCard (RFC 2426) and iCalendar (RFC 5545) share: `NAME:value`, CRLF, at most 75 octets a line.

const MAX_OCTETS = 75;

/** Text as a value: a comma or semicolon in it would start another value. */
export const contentText = (text: string): string =>
  text
    .replace(/[\\,;]/g, "\\$&")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/\p{Cc}/gu, " ");

/** A line longer than 75 octets goes on in lines that start with a space, cut between characters. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  let folded = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (octets + size > MAX_OCTETS) {
      folded += "\r\n ";
      octets = 1;
    }
    folded += char;
    octets += size;
  }
  return folded;
}

export const contentLines = (lines: string[]): string => lines.map((line) => `${foldLine(line)}\r\n`).join("");
