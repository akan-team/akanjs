/** What a new module's signal lets a person read who is not signed in, or null when nothing. */
export const openReadsNote = (module: string, signal: string) => {
  const open = [
    ...(/\bget:\s*Public\b/.test(signal) ? ["get"] : []),
    ...[...signal.matchAll(/(\w+):\s*init\(\{\s*guards:\s*\[Public\]/g)].map(([, name]) => name),
  ].map((name) => `\`${name}\``);
  if (!open.length) return null;
  return `Anybody can read ${module} until its guards change: ${open.join(" and ")} in lib/${module}/${module}.signal.ts.`;
};
