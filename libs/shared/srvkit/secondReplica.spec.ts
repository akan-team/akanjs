import type { NotificationService } from "@libs/shared/lib/notification/notification.service";
import type { UserService } from "@libs/shared/lib/user/user.service";
import { type BackendEnv, getEnv } from "akanjs/base";
import { AkanServer } from "akanjs/server";
import type { Service } from "akanjs/service";

interface Database {
  getConnection: () => { prepare: (sql: string) => { all: () => Promise<{ name: string; file: string }[]> } };
}

interface Order {
  type: "replica.order";
  id: string;
  work: "push" | "signOut";
  userId: string;
  value: string;
}

interface IpcMessage {
  type?: string;
  id?: string;
}

/**
 * Another process that serves this file's database and cache, as a second replica does. In `single` mode the gateway
 * carries the events between replicas, and `#relay` stands in for it; in `multiple` mode Redis does.
 */
export class SecondReplica {
  static readonly #relayed = ["pubsub.publish", "ws.revoke"];
  readonly port: number;
  readonly #child: Bun.Subprocess;
  readonly #answers = new Map<string, () => void>();
  readonly #send = process.send as ((message: IpcMessage) => boolean) | undefined;

  private constructor(files: Record<"data" | "solid", string>) {
    const probe = Bun.listen({ hostname: "0.0.0.0", port: 0, socket: { data: () => undefined } });
    this.port = probe.port;
    probe.stop(true);
    this.#child = Bun.spawn(["bun", import.meta.path], {
      env: { ...process.env, PORT: String(this.port), REPLICA_FILES: JSON.stringify(files) },
      stdout: "ignore",
      stderr: "inherit",
      ipc: (message: IpcMessage) => this.#hear(message),
    });
    process.send = ((message: IpcMessage) =>
      SecondReplica.#relayed.includes(message.type ?? "")
        ? this.#child.send(SecondReplica.#relay(message))
        : (this.#send?.call(process, message) ?? true)) as typeof process.send;
  }

  static async start(service: Service) {
    const { __database } = service as unknown as { __database: Database };
    const [{ file } = { file: "" }] = await __database.getConnection().prepare("PRAGMA database_list").all();
    const replica = new SecondReplica({ data: file, solid: file.replace(/\.db$/, ".solid.db") });
    await replica.#answered("ready");
    return replica;
  }

  static #relay(message: IpcMessage) {
    return message.type === "pubsub.publish" ? { ...message, type: "pubsub.deliver" } : message;
  }

  #hear(message: IpcMessage) {
    if (message.type === "replica.done") this.#answers.get(message.id ?? "")?.();
    else if (SecondReplica.#relayed.includes(message.type ?? ""))
      (process as NodeJS.EventEmitter).emit("message", SecondReplica.#relay(message));
  }

  async #answered(id: string) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    this.#answers.set(id, resolve);
    void this.#child.exited.then((code) => reject(new Error(`the second replica ended with ${code}`)));
    await promise;
  }

  async #order(work: Order["work"], userId: string, value: string) {
    const id = crypto.randomUUID();
    const answered = this.#answered(id);
    this.#child.send({ type: "replica.order", id, work, userId, value } satisfies Order);
    await answered;
  }

  async push(userId: string, title: string) {
    await this.#order("push", userId, title);
  }

  async signOut(userId: string, token: string) {
    await this.#order("signOut", userId, token);
  }

  async stop() {
    process.send = this.#send as typeof process.send;
    this.#child.kill();
    await this.#child.exited;
  }

  static async serve() {
    const [{ lib: util }, { lib: shared }] = await Promise.all([
      import("@libs/util/server"),
      import("@libs/shared/server"),
    ]);
    const { data, solid } = JSON.parse(process.env.REPLICA_FILES ?? "{}") as Record<"data" | "solid", string>;
    const pragmas = { journalMode: "WAL", synchronous: "NORMAL" } as const;
    const replicaEnv = {
      //? Never the env file: this process has no sandbox, and `getEnv()` holds no key of an outside service.
      ...getEnv(),
      port: Number(process.env.PORT),
      database: { sqlite: { filePath: data, ...pragmas, foreignKeys: true } },
      solid: { filePath: solid, ...pragmas },
    } as unknown as BackendEnv;
    const server = new AkanServer(process.env.AKAN_PUBLIC_APP_NAME ?? "", replicaEnv, "federation", util, shared);
    await server.start({ listen: true, web: false });
    process.on("message", (order: Order) => {
      if (order.type === "replica.order") void SecondReplica.#follow(server, order);
    });
    process.send?.({ type: "replica.done", id: "ready" });
  }

  static async #follow(server: AkanServer, { id, work, userId, value }: Order) {
    if (work === "push")
      await server
        .getService<NotificationService>("notification")
        .push([userId], { title: value, content: "body", level: "notice", isRecorded: false });
    else await server.getService<UserService>("user").subNotiDeviceTokenOfUser(userId, value);
    process.send?.({ type: "replica.done", id });
  }
}

//? `bun test` runs this file by itself too, and there it is the main one.
if (import.meta.main && process.env.REPLICA_FILES) await SecondReplica.serve();
