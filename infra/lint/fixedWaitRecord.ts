import path from "node:path";

export type FixedWaits = Record<string, number>;

export const fixedWaitsFile = path.join(import.meta.dir, "fixedWaits.json");

export const readFixedWaits = async () => (await Bun.file(fixedWaitsFile).json()) as FixedWaits;

export const totalOf = (waits: FixedWaits) => Object.values(waits).reduce((sum, count) => sum + count, 0);

//? A test file that moves or splits takes its waits along, so only a grown total tells that some were added.
export const grownPast = (recorded: FixedWaits, held: FixedWaits) =>
  totalOf(held) > totalOf(recorded)
    ? Object.entries(held)
        .filter(([file, count]) => count > (recorded[file] ?? 0))
        .map(([file]) => file)
    : [];
