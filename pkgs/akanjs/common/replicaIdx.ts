/** @internal */
export const replicaIdxOf = (value: string | undefined): number | null => {
  const raw = value?.trim();
  if (!raw) return null;
  const idx = Number(raw);
  return Number.isInteger(idx) && idx >= 0 ? idx : null;
};
