//? `URL.parse` needs Safari 18, Chrome 126 and Firefox 126, and `URL.canParse` Safari 17 and Chrome 120.
export const urlOf = (text: string, base?: string): URL | null => {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
};
