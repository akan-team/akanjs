import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";

const startServer = async (role: string, filePath: string, said: string[]) => {
  const server = Bun.spawn(
    [process.execPath, path.join(import.meta.dir, "solidQueueServer.fixture.ts"), role, filePath],
    {
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  void (async () => {
    for await (const chunk of server.stdout) said.push(...new TextDecoder().decode(chunk).trim().split("\n"));
  })();
  return server;
};

const until = async (said: string[], line: string) => {
  while (!said.includes(line)) await Bun.sleep(10);
};

describe("SolidQueue on two servers", () => {
  //? Windows has no signal that stops a process and lets it go on.
  test.skipIf(process.platform === "win32")(
    "leaves a running job with its server when the machine stopped both and let them go on",
    async () => {
      const filePath = path.join(tmpdir(), `solid-queue-servers-${crypto.randomUUID()}.db`);
      const said: string[] = [];
      const busy = await startServer("busy", filePath, said);
      await until(said, "busy runs");
      const idle = await startServer("idle", filePath, said);
      try {
        await until(said, "idle ready");
        for (let stop = 0; stop < 3; stop += 1) {
          await Bun.sleep(400 + 137 * stop);
          for (const { pid } of [busy, idle]) process.kill(pid, "SIGSTOP");
          await Bun.sleep(1_500);
          for (const { pid } of [idle, busy]) process.kill(pid, "SIGCONT");
        }
        await Bun.sleep(400);
        expect(said).not.toContain("idle runs");

        busy.kill("SIGKILL");
        await until(said, "idle runs");
      } finally {
        for (const server of [busy, idle]) server.kill("SIGKILL");
      }
    },
    20_000,
  );
});
