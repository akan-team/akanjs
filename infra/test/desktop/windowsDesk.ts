import { existsSync } from "node:fs";
import path from "node:path";
import { AppPage, until } from "../../../pkgs/@akanjs/native/scripts/vm/harness";

interface ConsoleCall {
  method?: string;
  params?: { args?: { value?: unknown }[] };
}
interface SeenEvent {
  event: string;
  data: unknown;
}

/**
 * A hosted Windows runner's desktop: PowerShell with the runner's administrator rights, and `person`, which does what
 * somebody at the screen does, without those rights (windowsPerson.ps1).
 */
export class WindowsDesk {
  static readonly #task = "akan-native-person";
  static readonly #script = path.join(import.meta.dir, "windowsPerson.ps1");

  readonly #out: string;
  #asked = 0;
  /** Whether a task with limited rights reaches the screen; without a session of its own it never starts. */
  #limited = true;

  constructor(out: string) {
    this.#out = out;
  }

  async powershell(script: string, timeout = 120_000): Promise<string> {
    //? A file, because the quotes and lines of a script do not survive a command line.
    const file = path.join(this.#out, "commands", `${++this.#asked}.ps1`);
    await Bun.write(file, `$ErrorActionPreference = 'Stop'\n${script}\n`);
    const proc = Bun.spawn(
      ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout },
    );
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    if ((await proc.exited) !== 0) throw new Error((stderr || stdout).trim().slice(0, 2_000));
    return stdout.trim();
  }

  /** The session the acts run in, which decides whether they run with limited rights. */
  async meetPerson(): Promise<string> {
    try {
      return await this.person("session");
    } catch (error) {
      this.#limited = false;
      return `${await this.person("session")}; no session with limited rights: ${String(error)}`;
    }
  }

  async person(act: string, one = "", two = ""): Promise<string> {
    const answer = path.join(this.#out, `person-${++this.#asked}-${act}.json`);
    const request = Buffer.from(JSON.stringify({ act, one, two, answer })).toString("base64");
    const file = WindowsDesk.#script;
    if (this.#limited)
      await this.powershell(
        `$action = New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${file}" ${request}'
$who = New-ScheduledTaskPrincipal -UserId (whoami) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName ${WindowsDesk.#task} -Action $action -Principal $who -Force | Out-Null
Start-ScheduledTask -TaskName ${WindowsDesk.#task}`,
      );
    else await this.powershell(`& "${file}" ${request}`);
    await until(`the answer to "${act} ${one}"`, () => existsSync(answer), 60_000);
    const { result, error } = (await Bun.file(answer).json()) as { result?: string; error?: string };
    if (error) throw new Error(error);
    return result ?? "";
  }

  /** What Windows wrote down about the package, for whoever reads a failed run. */
  async keepLogs(): Promise<void> {
    for (const log of [
      "Microsoft-Windows-AppXDeploymentServer/Operational",
      "Microsoft-Windows-AppModel-Runtime/Admin",
      "Microsoft-Windows-TWinUI/Operational",
      "Microsoft-Windows-PushNotification-Platform/Operational",
      "Application",
    ]) {
      const lines = await this.powershell(
        `Get-WinEvent -LogName '${log}' -MaxEvents 150 -ErrorAction SilentlyContinue | Format-List TimeCreated, Id, LevelDisplayName, Message | Out-String -Width 400`,
      ).catch(String);
      await Bun.write(path.join(this.#out, `${log.replace(/\W+/g, "-")}.log`), lines);
    }
  }
}

/** The page of the installed app, over the DevTools port a debug build opens. */
export class PackagedPage extends AppPage {
  /** DevTools lists the page under the app's address before that is loaded: a script may still run in the empty one. */
  async isLoaded(): Promise<boolean> {
    const { value } = await this.evaluate(
      `location.origin === "https://app.localhost" && window.__AKAN_NATIVE__?.__runtime ? "loaded" : ""`,
      "page",
    );
    return value === "loaded";
  }

  /** Notes every link and notification click the page hears from now on, and what waited for a listener. */
  async listen(): Promise<void> {
    const heard = await this.evaluate(
      `(async () => {
  const rt = window.__AKAN_NATIVE__.__runtime;
  if (window.__seen) return "already";
  const seen = (window.__seen = []);
  for (const [plugin, event] of [["app", "urlOpen"], ["local-notifications", "action"]]) {
    const key = plugin + String.fromCharCode(0) + event;
    if (!rt.listeners.has(key)) rt.listeners.set(key, new Set());
    rt.listeners.get(key).add((data) => seen.push({ event, data }));
    const answer = await rt.transport.send({ v: 1, id: ++rt.nextId, plugin, method: "$listen", args: { event } });
    if (!answer.ok) return JSON.stringify(answer);
  }
  return "listening";
})()`,
      "listen",
    );
    if (heard.value !== "listening" && heard.value !== "already")
      throw new Error(`the page cannot listen: ${JSON.stringify(heard)}`);
  }

  async seen(): Promise<SeenEvent[]> {
    const { value } = await this.evaluate("JSON.stringify(window.__seen ?? [])", "seen");
    return JSON.parse(value ?? "[]") as SeenEvent[];
  }

  /** What a bridge call answers, or its error as a thrown one. */
  async ask<Result>(plugin: string, method: string, args?: unknown): Promise<Result> {
    const { ok, result, error } = await this.bridge<Result>(plugin, method, args);
    if (!ok) throw new Error(`${plugin}.${method}: ${error?.code} ${error?.message}`);
    return result as Result;
  }

  /** The console lines of every window: DevTools repeats a page's earlier ones to whoever asks. */
  async console(): Promise<string> {
    const targets = (await (await fetch(`http://127.0.0.1:${this.port}/json`)).json()) as {
      type: string;
      webSocketDebuggerUrl?: string;
    }[];
    const pages = targets.flatMap(({ type, webSocketDebuggerUrl }) =>
      type === "page" && webSocketDebuggerUrl ? [webSocketDebuggerUrl] : [],
    );
    return (await Promise.all(pages.map(PackagedPage.#linesOf))).flat().join("\n");
  }

  static async #linesOf(url: string): Promise<string[]> {
    const lines: string[] = [];
    const ws = new WebSocket(url);
    const ended = Promise.withResolvers<void>();
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
    ws.onerror = () => ended.resolve();
    ws.onclose = () => ended.resolve();
    ws.onmessage = ({ data }) => {
      const { method, params } = JSON.parse(String(data)) as ConsoleCall;
      if (method === "Runtime.consoleAPICalled") lines.push((params?.args ?? []).map(({ value }) => value).join(" "));
    };
    await Promise.race([ended.promise, Bun.sleep(1_500)]);
    ws.close();
    return lines;
  }
}
