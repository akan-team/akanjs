/** The version resource wants four numbers: major.minor.patch.build. */
export function windowsVersion(version: string, build: number): string {
  const parts = version
    .split(/[.+-]/)
    .map((p) => Number.parseInt(p, 10))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .slice(0, 3);
  while (parts.length < 3) parts.push(0);
  return [...parts, Math.max(0, Math.floor(build))].join(".");
}
