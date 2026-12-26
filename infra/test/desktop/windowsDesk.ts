import path from "node:path";
import { AppPage } from "../../../pkgs/@akanjs/native/scripts/vm/harness";
import { WindowsHand } from "./windowsHand";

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
  readonly #out: string;
  readonly #runner: WindowsHand;
  readonly #person: WindowsHand;
  #commands = 0;
  /** Whether a task with limited rights reaches the screen; without a session of its own it never starts. */
  #limited = true;
  /** The last thing asked for, which a step that never ends was waiting on. */
  doing = "nothing yet";

  constructor(out: string) {
    this.#out = out;
    this.#runner = new WindowsHand(path.join(out, "asked-the-runner"), async (args) => {
      Bun.spawn(["powershell.exe", ...args], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    });
    this.#person = new WindowsHand(path.join(out, "asked-the-person"), (args) => this.#startPerson(args));
  }

  async #startPerson(args: string[]): Promise<void> {
    const line = ["-WindowStyle", "Hidden", ...args].map((arg) => (/[\s\\/]/.test(arg) ? `"${arg}"` : arg)).join(" ");
    const task = `akan-native-person-${Date.now()}`;
    await this.powershell(
      this.#limited
        ? `$action = New-ScheduledTaskAction -Execute powershell.exe -Argument '${line}'
$who = New-ScheduledTaskPrincipal -UserId (whoami) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName ${task} -Action $action -Principal $who | Out-Null
Start-ScheduledTask -TaskName ${task}`
        : `Start-Process powershell.exe -ArgumentList '${line}'`,
    );
  }

  async powershell(script: string, timeout = 120_000): Promise<string> {
    return await this.#runner.ask("run", await this.#written(script), "", timeout);
  }

  /** A script with the rights of somebody at the screen. */
  async asPerson(script: string, timeout = 300_000): Promise<string> {
    const file = await this.#written(script);
    return await this.#person.ask("run", file, "", timeout);
  }

  //? A file, because the quotes and lines of a script do not survive a command line.
  async #written(script: string): Promise<string> {
    const file = path.resolve(this.#out, "commands", `${++this.#commands}.ps1`);
    this.doing = `PowerShell for ${path.basename(file)}: ${script.trim().split("\n")[0]?.slice(0, 200)}`;
    await Bun.write(file, `$ErrorActionPreference = 'Stop'\n${script}\n`);
    return file;
  }

  /** The processes this one started and theirs, with their command lines. */
  async started(): Promise<string> {
    return await this.powershell(`$all = Get-CimInstance Win32_Process
function Show($parent, $depth) {
  $all | Where-Object { $_.ParentProcessId -eq $parent -and $_.ProcessId -ne $PID } | ForEach-Object {
    $age = [int]((Get-Date) - $_.CreationDate).TotalSeconds
    $line = "$($_.CommandLine)"
    "$('  ' * $depth)$($_.ProcessId) $($_.Name), $age s: $($line.Substring(0, [Math]::Min(300, $line.Length)))"
    Show $_.ProcessId ($depth + 1)
  }
}
Show ${process.pid} 0`);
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

  /** Answers what Windows asks at a first start, which covers the screen until then. */
  async closeFirstQuestions(): Promise<void> {
    console.info(`   ${await this.person("closeFirstQuestions", "", "", 150_000)}`);
  }

  async person(act: string, one = "", two = "", timeout = 120_000): Promise<string> {
    this.doing = `a person for "${act} ${one}"`;
    return await this.#person.ask(act, one, two, timeout);
  }

  /** Changes the user's environment variables; who starts an app from now on has them as they are. */
  async setEnv(values: Record<string, string | null>): Promise<void> {
    await this.powershell(
      Object.entries(values)
        .map(
          ([name, value]) =>
            `[Environment]::SetEnvironmentVariable('${name}', ${value === null ? "$null" : `'${value}'`}, 'User')`,
        )
        .join("; "),
    );
    await this.#person.leave();
  }

  async leave(): Promise<void> {
    await this.#person.leave();
    await this.#runner.leave();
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
  /** The last thing asked of it. */
  doing = "nothing yet";

  override async call<T>(method: string, params: Record<string, unknown>, what: string, timeout?: number) {
    this.doing = `${method} (${what})`;
    return await super.call<T>(method, params, what, timeout);
  }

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
