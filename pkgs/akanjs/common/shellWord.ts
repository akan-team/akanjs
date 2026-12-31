/** @internal */
export const isPlainShellWord = (word: string, platform: NodeJS.Platform = process.platform): boolean =>
  (platform === "win32" ? /^[\w@%+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/).test(word);

/** @internal */
export const shellWord = (word: string, platform: NodeJS.Platform = process.platform): string => {
  if (isPlainShellWord(word, platform)) return word;
  if (platform === "win32") return `"${word.replaceAll('"', '\\"')}"`;
  return `'${word.replaceAll("'", "'\\''")}'`;
};
