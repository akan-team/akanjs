import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/commandDecorators";
import { createTempApp, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";
import { DbRunner } from "./db.runner";
import { DbScript } from "./db.script";

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});
const track = tempRoots();

describe("DbRunner", () => {
  test("dbup brings up only what a mode runs on", async () => {
    const { app } = track(await createTempApp("demo"));
    const runner = new DbRunner();
    const calls: string[][] = [];
    app.workspace.spawn = (async (_command: string, args: string[]) => {
      calls.push(args);
      return "";
    }) as never;

    expect(await runner.dbup(app.workspace, "multiple")).toBe(false);
    expect(calls.at(-1)).toEqual(["compose", "up", "-d", "redis"]);
    await runner.dbup(app.workspace, "cluster");
    expect(calls.at(-1)).toEqual(["compose", "up", "-d", "redis", "postgres"]);
  });

  test("the local compose file dbup writes publishes Redis and Postgres on loopback only", async () => {
    const { app } = track(await createTempApp("demo"));
    app.workspace.spawn = (async () => "") as never;

    await new DbRunner().dbup(app.workspace, "cluster");
    const compose = Bun.YAML.parse(
      await Bun.file(`${app.workspace.workspaceRoot}/local/docker-compose.yaml`).text(),
    ) as { services: { redis: { ports: string[] }; postgres: { ports: string[] } } };

    expect(compose.services.redis.ports).toEqual(["127.0.0.1:6379:6379"]);
    expect(compose.services.postgres.ports).toEqual(["127.0.0.1:5432:5432"]);
  });

  test("dbup names the service an older local compose file lacks instead of failing inside docker", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(
      `${app.workspace.workspaceRoot}/local/docker-compose.yaml`,
      "services:\n  redis:\n    image: redis\n",
    );
    const runner = new DbRunner();
    const spawn = mock(async () => "");
    app.workspace.spawn = spawn as never;

    await expect(runner.dbup(app.workspace, "cluster")).rejects.toThrow(
      "local/docker-compose.yaml declares no postgres service",
    );
    expect(spawn).not.toHaveBeenCalled();
  });

  test("transfers a database by booting the app as a script in the mode the shell names", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(`${app.cwdPath}/server.ts`, "export const server = {};\n");
    const runner = new DbRunner();
    const spawn = mock(async () => "");
    app.spawn = spawn as never;
    app.getCommandEnv = (env: Record<string, string>) => ({ ...env, AKAN_PUBLIC_APP_NAME: "demo" });
    app.getDatabaseModeEnv = async () => ({ AKAN_DATABASE_MODE: "cluster", AKAN_DATABASE_MODES: "single,cluster" });

    await runner.transferDatabase(app, "import", "local/transfer");

    const [command, args, options] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(command).toBe("bun");
    expect(args[1]).toContain(
      `importFrom(${JSON.stringify(path.join(app.workspace.workspaceRoot, "local/transfer"))})`,
    );
    expect(options.env).toMatchObject({ AKAN_COMMAND_TYPE: "script", AKAN_DATABASE_MODE: "cluster" });
  });
});

describe("db prompts on a stdin that is not a terminal", () => {
  const ownIsTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  beforeEach(() => {
    Object.defineProperty(process.stdin, "isTTY", { value: undefined, configurable: true });
  });
  afterEach(() => {
    if (ownIsTTY) Object.defineProperty(process.stdin, "isTTY", ownIsTTY);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  });
  test("a database mode's missing packages are named to install instead of asked about", async () => {
    await expect(new DbScript().confirmDatabaseModeDependencyInstall("cluster", ["postgres@3.4.5"])).rejects.toThrow(
      "Database mode 'cluster' requires missing dependencies: postgres@3.4.5: stdin is not a terminal to prompt on, so install them first with `bun add postgres@3.4.5`.",
    );
  });
});
