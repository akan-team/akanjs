const mark = /\s*\/\/\s*\[!code[^\]]*\]/g;

/**
 * A sample as it stands once its change is made: `[!code --]` takes a line away, `[!code --:3]` three of them, and
 * every other mark only tells the page how to draw the lines.
 */
export const shownCode = (code: string) => {
  const shown: string[] = [];
  let removedNum = 0;
  for (const line of code.split("\n")) {
    const removal = /\/\/\s*\[!code\s+--(?::(\d+))?\]/.exec(line);
    if (removal) removedNum = Math.max(removedNum, Number(removal[1] ?? 1));
    if (removedNum > 0) {
      removedNum -= 1;
      continue;
    }
    const text = line.replace(mark, "");
    if (text.trim() || !line.trim()) shown.push(text);
  }
  return shown.join("\n");
};
