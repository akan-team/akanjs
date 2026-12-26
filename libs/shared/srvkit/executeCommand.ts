import { spawn } from "node:child_process";
import type { Logger } from "akanjs/common";

interface OutputCapture {
  append(text: string): unknown;
  readonly text: string;
}

interface ExecuteCommandStreamOptions {
  logger?: Logger;
  onStdout?: (chunk: string) => void | Promise<void>;
  onStderr?: (chunk: string) => void | Promise<void>;
  capture?: { stdout: OutputCapture; stderr: OutputCapture };
  timeoutMs?: number;
}

//? An argument, a leading assignment or a heredoc can hold a secret, and this text reaches logs and people.
const programOf = (command: string) => /^(?:bash -lc ')?([\w./-]+)(?=[\s']|$)/.exec(command.trim())?.[1] ?? "sh";

export const executeCommand = (command: string, logger?: Logger): Promise<{ stdout: string; stderr: string }> => {
  return executeCommandStream(command, { logger });
};

export const executeCommandStream = (
  command: string,
  { logger, onStdout, onStderr, capture, timeoutMs }: ExecuteCommandStreamOptions = {},
): Promise<{ stdout: string; stderr: string }> => {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    //? A group of its own, so a timeout kills what the shell started too: killing the shell alone leaves them running.
    const proc = spawn("sh", ["-c", command], { stdio: "pipe", detached: !!timeoutMs });
    let isTimedOut = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          isTimedOut = true;
          try {
            if (proc.pid) process.kill(-proc.pid, "SIGKILL");
          } catch (error) {
            //? ESRCH is a group that already exited while a process it moved out still holds the pipes; a throw from this timer is uncaught, and the server exits on one.
            if ((error as { code?: string }).code !== "ESRCH")
              logger?.warn(`Failed to kill the process group of a timed-out command: ${String(error)}`);
          }
          const late = new Error(`Command timed out after ${timeoutMs}ms: ${programOf(command)}`);
          const printed = capture ? { stdout: capture.stdout.text, stderr: capture.stderr.text } : { stdout, stderr };
          reject(Object.assign(late, printed));
        }, timeoutMs)
      : null;

    let stdout = "";
    let stderr = "";
    const callbacks: Promise<unknown>[] = [];

    //? A piece ends anywhere, also inside a letter of several bytes: the decoder of the stream holds that part back.
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      logger?.debug(chunk);
      if (capture) capture.stdout.append(chunk);
      else stdout += chunk;
      if (onStdout) callbacks.push(Promise.resolve(onStdout(chunk)));
    });
    proc.stderr.on("data", (chunk: string) => {
      logger?.debug(chunk);
      if (capture) capture.stderr.append(chunk);
      else stderr += chunk;
      if (onStderr) callbacks.push(Promise.resolve(onStderr(chunk)));
    });

    proc.on("close", async (code) => {
      if (timer) clearTimeout(timer);
      if (isTimedOut) return;
      await Promise.allSettled(callbacks);
      if (capture) {
        stdout = capture.stdout.text;
        stderr = capture.stderr.text;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        if (stderr) logger?.error(stderr);
        const error = new Error(`Command failed with code ${code}: ${programOf(command)}`);
        Object.assign(error, { stdout, stderr });
        reject(error);
      }
    });

    proc.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(Object.assign(error, { spawnargs: undefined }));
    });
    return { stdout, stderr };
  });
};
