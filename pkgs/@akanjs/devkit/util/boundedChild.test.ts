import { describe, expect, test } from "bun:test";
import { BoundedChild } from "./boundedChild";
import { CliError } from "./cliError";

const evaluated = (script: string) => [process.execPath, "--eval", script];
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe("BoundedChild", () => {
  test("gives everything a command printed, with how it ended", async () => {
    const script = 'await Bun.write(Bun.stdout, "é".repeat(500_000)); console.error("said"); process.exit(3);';
    const { stdout, stderr, exitCode, signalCode } = await BoundedChild.run(evaluated(script), {
      name: "a checker",
      cwd: import.meta.dir,
    });

    expect(stdout).toBe("é".repeat(500_000));
    expect({ stderr, exitCode, signalCode }).toEqual({ stderr: "said\n", exitCode: 3, signalCode: null });
  });

  test("stops a command that never exits, and says which one and how to give it longer", async () => {
    const { promise: pid, resolve } = Promise.withResolvers<number>();
    using server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        resolve(Number(await request.text()));
        return new Response();
      },
    });
    const script = `await fetch("${server.url}", { method: "POST", body: String(process.pid) }); setInterval(() => {}, 1000);`;
    const error = await BoundedChild.run(evaluated(script), {
      name: "bun lint",
      cwd: import.meta.dir,
      limitMs: 1_500,
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).message).toContain("bun lint was still running after");
    expect((error as CliError).message).toContain(BoundedChild.limitVariable);
    expect(isAlive(await pid)).toBe(false);
  }, 20_000);

  test("lets a command run on under a limit longer than a timer takes", async () => {
    const previous = process.env[BoundedChild.limitVariable];
    try {
      for (const minutes of ["99999", "Infinity"]) {
        process.env[BoundedChild.limitVariable] = minutes;
        const { stdout } = await BoundedChild.run(evaluated('await Bun.sleep(50); console.log("done");'), {
          name: "a checker",
          cwd: import.meta.dir,
        });
        expect(stdout).toBe("done\n");
      }
    } finally {
      if (previous === undefined) delete process.env[BoundedChild.limitVariable];
      else process.env[BoundedChild.limitVariable] = previous;
    }
  });

  test("does not wait for a process the command left behind, which still holds its output open", async () => {
    const left = 'Bun.spawn([process.execPath, "--eval", "await Bun.sleep(15_000)"], { stdout: "inherit" }).unref();';
    const started = performance.now();
    const { stdout, exitCode } = await BoundedChild.run(evaluated(`${left} console.log("done"); process.exit(0);`), {
      name: "a checker",
      cwd: import.meta.dir,
    });

    expect({ stdout, exitCode }).toEqual({ stdout: "done\n", exitCode: 0 });
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 20_000);
});
