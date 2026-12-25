import { SqliteInsightProcesses } from "./SqliteInsightProcesses";

const spawn = Bun.spawn;
Bun.spawn = ((...args: Parameters<typeof spawn>) => {
  const child = spawn(...args);
  process.stdout.write(`${child.pid}\n`);
  return child;
}) as typeof spawn;

await new SqliteInsightProcesses().ask(
  {
    file: process.argv[2] ?? "",
    source: "source",
    hiddenColumn: "_doc",
    hiddenTables: "_has_",
    statement: process.argv[3] ?? "",
  },
  60_000,
  new AbortController().signal,
);
