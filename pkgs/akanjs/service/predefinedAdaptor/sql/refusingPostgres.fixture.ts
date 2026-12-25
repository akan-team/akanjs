import type { Socket, TCPSocketListener } from "bun";
import postgres from "postgres";
import { PostgresPool } from "./driver/postgresPool";

const text = (value: string) => Buffer.from(`${value}\0`);
const int = (value: number, bytes: 2 | 4) => {
  const buffer = Buffer.alloc(bytes);
  buffer.writeIntBE(value, 0, bytes);
  return buffer;
};
const message = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), int(body.length + 4, 4), body]);
};

class Session {
  readonly #server: RefusingPostgres;
  #left: Buffer = Buffer.alloc(0);
  #loggedIn = false;
  #status = "I";
  readonly #prepared = new Map<string, string>();
  /** After an error everything up to the next Sync is passed over. */
  #passing = false;

  constructor(server: RefusingPostgres) {
    this.#server = server;
  }

  answersTo(data: Buffer): Buffer {
    this.#left = Buffer.concat([this.#left, data]);
    const answers: Buffer[] = [];
    for (;;) {
      const head = this.#loggedIn ? 1 : 0;
      if (this.#left.length < head + 4) break;
      const end = head + this.#left.readInt32BE(head);
      if (this.#left.length < end) break;
      const type = this.#loggedIn ? String.fromCharCode(this.#left[0]) : "login";
      answers.push(...this.#answer(type, this.#left.subarray(head + 4, end)));
      this.#loggedIn = true;
      this.#left = this.#left.subarray(end);
    }
    return Buffer.concat(answers);
  }

  #answer(type: string, body: Buffer): Buffer[] {
    const ready = () => message("Z", Buffer.from(this.#status));
    if (type === "S") {
      this.#passing = false;
      return [ready()];
    }
    if (this.#passing) return [];
    switch (type) {
      case "login":
        return [message("R", int(0, 4)), message("K", int(1, 4), int(1, 4)), ready()];
      case "Q":
        return [this.#run(body.toString("utf8", 0, body.length - 1), body), ready()];
      case "P": {
        const [name, statement] = body.toString("utf8").split("\0");
        this.#prepared.set(name, statement);
        return this.#isAborted(statement) ? [this.#refuse("25P02", "current transaction is aborted")] : [message("1")];
      }
      case "D": {
        const params = this.#named(body.toString("utf8", 1)).match(/\$\d+/g) ?? [];
        return [message("t", int(params.length, 2), ...params.map(() => int(25, 4))), message("n")];
      }
      case "B":
        return [message("2"), this.#run(this.#named(body.toString("utf8").split("\0")[1]), body)];
      default:
        return [];
    }
  }

  #named(name: string) {
    return this.#prepared.get(name.split("\0")[0]) ?? "";
  }

  #isAborted(statement: string) {
    return this.#status === "E" && !/^rollback/i.test(statement);
  }

  #run(statement: string, body: Buffer) {
    this.#server.asked.push(statement.split(" ")[0].toLowerCase());
    if (this.#isAborted(statement)) return this.#refuse("25P02", "current transaction is aborted");
    if (body.includes(this.#server.taken))
      return this.#refuse("23505", 'duplicate key value violates unique constraint "account_email_unique"', {
        D: `Key (email)=(${this.#server.taken}) already exists.`,
        t: "account",
        n: "account_email_unique",
      });
    if (/^begin/i.test(statement)) this.#status = "T";
    if (/^(commit|rollback)/i.test(statement)) this.#status = "I";
    return message("C", text(statement));
  }

  #refuse(code: string, told: string, more: Record<string, string> = {}) {
    this.#passing = true;
    if (this.#status === "T") this.#status = "E";
    const fields = { S: "ERROR", V: "ERROR", C: code, M: told, ...more };
    return message("E", ...Object.entries(fields).map(([key, value]) => text(`${key}${value}`)), Buffer.alloc(1));
  }
}

/**
 * The other end of the driver for a machine without Postgres: it takes every statement, stores nothing, refuses a
 * statement that holds `taken` as a unique index does, and from then on all others until the transaction is over.
 */
export class RefusingPostgres {
  readonly asked: string[] = [];
  readonly pool: PostgresPool;
  readonly #listener: TCPSocketListener<Session>;

  constructor(readonly taken: string) {
    this.#listener = Bun.listen<Session>({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: (socket: Socket<Session>) => {
          socket.data = new Session(this);
        },
        data: (socket, data) => {
          socket.write(socket.data.answersTo(data));
        },
      },
    });
    const { port } = this.#listener;
    this.pool = new PostgresPool({
      size: 1,
      open: (options) => postgres({ host: "127.0.0.1", port, max: 1, fetch_types: false, ...options }),
    });
  }

  async close() {
    await this.pool.end();
    this.#listener.stop(true);
  }
}
