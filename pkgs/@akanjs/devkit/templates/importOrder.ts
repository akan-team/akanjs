const digitRunAt = (name: string, idx: number) => /^\d+/.exec(name.slice(idx))?.[0] ?? "";

//? The order `bun fmt` gives module paths within a group: letters without their case and a run of digits by its
//? value. Two paths that differ only in case keep the order they were written in.
export const compareImportPaths = (a: string, b: string): number => {
  const [lowerA, lowerB] = [a.toLowerCase(), b.toLowerCase()];
  for (let idx = 0; idx < lowerA.length && idx < lowerB.length;) {
    const [runA, runB] = [digitRunAt(lowerA, idx), digitRunAt(lowerB, idx)];
    if (runA && runB && Number(runA) !== Number(runB)) return Number(runA) - Number(runB);
    if (runA && runB && runA !== runB) return runA < runB ? -1 : 1;
    if (runA && runB) idx += runA.length;
    else if (lowerA.charAt(idx) !== lowerB.charAt(idx)) return lowerA.charAt(idx) < lowerB.charAt(idx) ? -1 : 1;
    else idx++;
  }
  return lowerA.length - lowerB.length;
};

//? Import specifiers take the same order, and of two names that differ only in case the uppercase one comes first.
export const compareImportNames = (a: string, b: string): number =>
  compareImportPaths(a, b) || (a < b ? -1 : a > b ? 1 : 0);
