const editsBetween = (from: string, to: string): number => {
  let row = Array.from({ length: to.length + 1 }, (_, idx) => idx);
  for (const [at, letter] of [...from].entries()) {
    const next = [at + 1];
    for (let idx = 1; idx < row.length; idx++)
      next.push(
        Math.min((row[idx] ?? 0) + 1, (next[idx - 1] ?? 0) + 1, (row[idx - 1] ?? 0) + Number(to[idx - 1] !== letter)),
      );
    row = next;
  }
  return row[to.length] ?? 0;
};

/** The known name a misspelt one was most likely meant to be, or `null` when none is within a third of its length. */
export const nearestName = (stray: string, known: Iterable<string>): string | null => {
  const written = stray.toLowerCase();
  let near: { name: string; edits: number } | null = null;
  for (const name of known) {
    const most = near ? near.edits - 1 : Math.max(1, Math.floor(stray.length / 3));
    if (Math.abs(name.length - stray.length) > most) continue;
    const edits = editsBetween(written, name.toLowerCase());
    if (edits <= most) near = { name, edits };
  }
  return near?.name ?? null;
};
