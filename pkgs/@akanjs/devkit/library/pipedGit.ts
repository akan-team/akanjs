import { CliError } from "../util/cliError";

interface PipedGitOptions {
  cwd: string;
  stdin: Blob | string;
  env?: NodeJS.ProcessEnv;
  /** Exit codes that are an answer, as 1 is of `check-ignore`: nothing matched. */
  answers?: number[];
}

/** Runs git on input of its own, and answers bytes: a pack or a font is no text, which `Executor.spawn` takes it for. */
export const pipedGit = async (
  args: string[],
  { cwd, stdin, env = process.env, answers = [0] }: PipedGitOptions,
): Promise<Uint8Array<ArrayBuffer>> => {
  const input = typeof stdin === "string" ? new Blob([stdin]) : stdin;
  const running = Bun.spawn(["git", ...args], { cwd, env, stdin: input, stdout: "pipe", stderr: "pipe" });
  const [output, problem, code] = await Promise.all([
    new Response(running.stdout).bytes(),
    new Response(running.stderr).text(),
    running.exited,
  ]);
  if (!answers.includes(code)) throw new CliError("failed", `git ${args[0]} failed in ${cwd}: ${problem.trim()}`);
  return output;
};
