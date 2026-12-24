import path from "node:path";

export const fixedWaitsFile = path.join(import.meta.dir, "fixedWaits.json");

export const readFixedWaits = async () => (await Bun.file(fixedWaitsFile).json()) as Record<string, number>;
