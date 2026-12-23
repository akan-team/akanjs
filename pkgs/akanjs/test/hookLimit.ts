import { availableParallelism, loadavg } from "node:os";

const FREE_MACHINE_MS = 30_000;

//? Bun's limit is a wall clock, which also runs while other processes hold the cores. Windows reports a load of 0.
export const hookLimitMs = (load = loadavg()[0] ?? 0, cores = availableParallelism()) =>
  Math.round(FREE_MACHINE_MS * Math.max(1, load / cores));
