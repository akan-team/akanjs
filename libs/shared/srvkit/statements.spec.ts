import { AsyncLocalStorage } from "node:async_hooks";

//? akanjs asks how many rows an index finds before it reads a sorted list, once more each time they grow fourfold.
const indexLook = /^SELECT 1 FROM .* LIMIT 1 OFFSET \?$/s;

interface Sent {
  sql: string;
  shape: { verb: string; table?: string };
}
interface Sink {
  sent(statement: Sent, ...rest: unknown[]): void;
}

const heard = new AsyncLocalStorage<string[]>();
let isListening = false;

const listen = () => {
  if (isListening) return;
  isListening = true;
  const probe = (process as unknown as { __akanStatementProbe: { sink: Sink | null } }).__akanStatementProbe;
  const { sink } = probe;
  probe.sink = {
    sent: (statement, ...rest) => {
      sink?.sent(statement, ...rest);
      if (!indexLook.test(statement.sql))
        heard.getStore()?.push(`${statement.shape.verb} ${statement.shape.table ?? ""}`.trim());
    },
  };
};

/** Every database statement `work` itself sent, as `<verb> <table>`; what other work sends meanwhile is left out. */
export const statementsOf = async (work: () => Promise<unknown>) => {
  listen();
  const statements: string[] = [];
  await heard.run(statements, work);
  return statements;
};
