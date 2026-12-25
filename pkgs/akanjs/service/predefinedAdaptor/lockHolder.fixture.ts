import type { Database } from "bun:sqlite";

/**
 * Commits the transaction `holder` has open once this process has gone round its loop a hundred times. A wait for that
 * lock which stops the process, whole or 50 ms at a time, runs out of its patience before, however slow the machine is.
 */
export const commitAfterTurns = async (holder: Database) => {
  for (let turn = 0; turn < 100; turn += 1) await Bun.sleep(1);
  holder.run("COMMIT");
};
