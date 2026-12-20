export class CommandLine {
  //? Windows refuses a command line past 32,767 characters (ENAMETOOLONG), and a whole workspace scaffold passes it.
  static readonly #pathArgsBudget = 24_000;

  static batchArgs(args: string[], budget = CommandLine.#pathArgsBudget): string[][] {
    const batches: string[][] = [];
    let batch: string[] = [];
    let length = 0;
    for (const arg of args) {
      const cost = arg.length + 3;
      if (batch.length > 0 && length + cost > budget) {
        batches.push(batch);
        batch = [];
        length = 0;
      }
      batch.push(arg);
      length += cost;
    }
    if (batch.length > 0) batches.push(batch);
    return batches;
  }
}
