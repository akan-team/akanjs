import { describe, expect, it } from "bun:test";
import { executeCommandStream } from "./executeCommand";

describe("executeCommandStream", () => {
  it("rejects a timed-out command whose process group already exited, and the process stays up", async () => {
    const script = [
      `import { executeCommandStream } from ${JSON.stringify(`${import.meta.dir}/executeCommand.ts`)};`,
      `process.on("uncaughtException", (error) => { console.info("uncaught", error.code); process.exit(3); });`,
      `const outcome = await executeCommandStream("bash -c 'set -m; sleep 2 & exit 0'", { timeoutMs: 500 }).then(`,
      `  () => "resolved",`,
      `  (error) => String(error),`,
      `);`,
      `await Bun.sleep(200);`,
      `console.info(outcome);`,
      `process.exit(0);`,
    ].join("\n");
    const run = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
    const [code, stdout] = await Promise.all([run.exited, new Response(run.stdout).text()]);
    expect({ code, outcome: stdout.trim() }).toEqual({ code: 0, outcome: expect.stringContaining("timed out") });
  }, 10_000);

  it("names the program that failed or ran late, and nothing it was given", async () => {
    const wrapped = "bash -lc 'false --token s3cret'";
    for (const [command, program] of [
      ["false --token s3cret", "false"],
      [wrapped, "false"],
      ["TOKEN=s3cret false", "sh"],
      ["cat > /dev/null <<'EOF' && false\ns3cret\nEOF", "cat"],
    ] as const)
      await expect(executeCommandStream(command)).rejects.toThrow(new Error(`Command failed with code 1: ${program}`));
    const late = await executeCommandStream("sleep 5; echo s3cret", { timeoutMs: 200 }).catch(
      (error: unknown) => error,
    );
    expect(String(late)).toBe("Error: Command timed out after 200ms: sleep");
    expect((late as Error).stack).not.toContain("s3cret");
  });

  it("keeps a letter whole that falls on the edge between two pieces of output", async () => {
    const line = "a가나다라마바사";
    const print = `"${process.execPath}" -e 'for (const out of [process.stdout, process.stderr]) out.write("${line}".repeat(40_000))'`;
    const pieces: string[] = [];
    const { stdout, stderr } = await executeCommandStream(print, { onStdout: (piece) => void pieces.push(piece) });
    for (const text of [stdout, stderr, pieces.join("")]) {
      expect(text).toHaveLength(line.length * 40_000);
      expect(text).not.toContain("\uFFFD");
    }
    expect(pieces.length).toBeGreaterThan(1);
  });

  it("rejects a command still running when its timeout passes", async () => {
    await expect(executeCommandStream("sleep 5", { timeoutMs: 200 })).rejects.toThrow("timed out");
  });
});
