import { spyOn } from "bun:test";
import { OpsCommand } from "./opsCommand";

//* Runs one `ops` command here and hands back what it printed.
export const opsOutput = async (...argv: string[]) => {
  const written: Record<"stdout" | "stderr", string[]> = { stdout: [], stderr: [] };
  const spies = (["stdout", "stderr"] as const).map((name) =>
    spyOn(process[name], "write").mockImplementation((chunk: unknown) => {
      written[name].push(String(chunk));
      return true;
    }),
  );
  try {
    const code = await OpsCommand.run(argv);
    return { code, out: written.stdout.join(""), err: written.stderr.join("") };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
};
