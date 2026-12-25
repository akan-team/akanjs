/** What an insight process is asked, on one line of its input. */
export interface InsightQuestion {
  file: string;
  /** The name the file is attached under. */
  source: string;
  /** The column no table shows. */
  hiddenColumn: string;
  /** Tables whose name begins so show nothing. */
  hiddenTables: string;
  statement: string;
}

/** What JSON has no form for is told in an object, which no cell of SQLite is. */
export type InsightCell = string | number | null | { bytes: string } | { number: string };

export interface InsightAnswer {
  rows?: Record<string, InsightCell>[];
  failure?: { at: "open" | "query"; message: string; errno?: number };
}

//? The schema is read and the query run in one transaction, so no table made in between is left without its view.
const answering = `
const { Database } = require("bun:sqlite");
const quoted = (name) => '"' + name.replaceAll('"', '""') + '"';
const cellOf = (key, value) => {
  if (value instanceof Uint8Array) return { bytes: value.toBase64() };
  if (typeof value !== "number" || (Number.isFinite(value) && !Object.is(value, -0))) return value;
  return { number: Object.is(value, -0) ? "-0" : String(value) };
};
self.onmessage = ({ data: { file, source, hiddenColumn, hiddenTables, statement } }) => {
  let at = "open";
  try {
    const db = new Database(":memory:");
    db.run("PRAGMA busy_timeout = 5000");
    db.query("ATTACH DATABASE ? AS " + quoted(source)).run(file);
    db.run("BEGIN");
    const relations = db.query("SELECT name FROM " + quoted(source) + ".sqlite_schema WHERE type IN ('table', 'view')");
    for (const { name } of relations.all()) {
      const columns = db.query("SELECT name FROM pragma_table_info(?, ?)").all(name, source).map((column) => column.name);
      const kept = name.startsWith(hiddenTables) ? [] : columns.filter((column) => column.toLowerCase() !== hiddenColumn);
      if (kept.length === columns.length) continue;
      const shown = kept.length ? kept.map(quoted).join(", ") : 'NULL AS "hidden"';
      db.run("CREATE TEMP VIEW " + quoted(name) + " AS SELECT " + shown + " FROM " + quoted(source) + "." + quoted(name));
    }
    db.run("PRAGMA query_only = ON");
    at = "query";
    postMessage(JSON.stringify({ rows: db.query(statement).all() }, cellOf));
  } catch (error) {
    postMessage(JSON.stringify({ failure: { at, message: String(error.message), errno: error.errno } }));
  }
};
`;

/**
 * The whole program of an insight process, given to Bun as it stands here: all it is told comes through its input. The
 * query holds a thread of its own, since the main one has to see the input end, which is how a killed server is noticed
 * on every system.
 */
export const insightProcessCode = `
const input = Bun.stdin.stream().getReader();
const decoder = new TextDecoder();
let question = "";
while (!question.includes("\\n")) {
  const { value, done } = await input.read();
  if (done) process.exit(1);
  question += decoder.decode(value, { stream: true });
}
const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(answering)}])));
worker.onerror = ({ message }) => {
  console.error(message);
  process.exit(1);
};
worker.onmessage = async ({ data }) => {
  await Bun.write(Bun.stdout, data);
  process.exit(0);
};
worker.postMessage(JSON.parse(question));
while (!(await input.read()).done);
process.kill(process.pid, "SIGKILL");
`;
