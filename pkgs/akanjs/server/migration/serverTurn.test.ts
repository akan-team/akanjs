import { beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { MigrationError } from "./migrationError";
import { ServerTurn } from "./serverTurn";

let dir = "";
beforeEach(() => {
  dir = TestFolders.make("akan-server-turn").dir;
});
const codeOf = async (turn: Promise<unknown>) => await turn.then(() => null, MigrationError.codeOf);

describe("the turn of one server to migrate the database", () => {
  test("is waited for, and goes on to the next one as it ends", async () => {
    const order: string[] = [];
    const end = await ServerTurn.take(dir);
    const next = ServerTurn.take(dir).then((endNext) => {
      order.push("next");
      endNext();
    });
    await Bun.sleep(250);
    order.push("first");
    end();
    await next;
    expect(order).toEqual(["first", "next"]);
  });

  test("is refused as `locked` to one that waited long enough", async () => {
    const end = await ServerTurn.take(dir);
    expect(await codeOf(ServerTurn.take(dir, 150))).toBe("locked");
    end();
    expect(await codeOf(ServerTurn.take(dir, 0))).toBeNull();
  });

  test("ends with a server that is killed", async () => {
    const holds = Promise.withResolvers<void>();
    const server = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { ServerTurn } from ${JSON.stringify(path.join(import.meta.dir, "serverTurn.ts"))};
//? Dropped, it is collected, and the lock's database closed with it.
globalThis.endTurn = await ServerTurn.take(${JSON.stringify(dir)});
Bun.gc(true);
process.send("holds");
setInterval(() => {}, 1000);`,
      ],
      { stdout: "inherit", stderr: "inherit", ipc: () => holds.resolve() },
    );
    await holds.promise;
    expect(await codeOf(ServerTurn.take(dir, 0))).toBe("locked");
    server.kill("SIGKILL");
    await server.exited;
    expect(await codeOf(ServerTurn.take(dir, 5_000))).toBeNull();
  }, 30_000);

  test("is not waited for where the lock cannot be taken at all", async () => {
    writeFileSync(path.join(dir, ServerTurn.fileName), "no lock file ".repeat(100));
    await expect(ServerTurn.take(dir)).rejects.toThrow("not a database");
  });
});
