import { mkdir } from "node:fs/promises";
import path from "node:path";
import { toastActivator } from "../../../pkgs/@akanjs/native/packages/desktop/src/msix";
import type {
  NotificationButtons,
  NotificationRequest,
} from "../../../pkgs/@akanjs/native/plugins/local-notifications/src/index";
import { normalizeSchedule } from "../../../pkgs/@akanjs/native/plugins/local-notifications/src/schedule";
import { until } from "../../../pkgs/@akanjs/native/scripts/vm/harness";
import { PackagedPage, WindowsDesk } from "./windowsDesk";

/**
 * The native sample app installed on a hosted Windows runner in one of the forms people get it, and used as a person
 * does. Every step runs, whatever failed before it; the end lists what did. What a run writes down is in the folder
 * `name` of the runner's temporary folder.
 */
export abstract class WindowsAppRun {
  protected static readonly sample = path.resolve(import.meta.dir, "../../../pkgs/@akanjs/native/examples/sample");
  protected static readonly app = { id: "com.akanjs.sample", exe: "sample.exe", scheme: "akansample" };
  protected static readonly port = 9377;
  static readonly #buttons: NotificationButtons = [
    { id: "reply", title: "Reply", input: true },
    { id: "mute", title: "Mute" },
  ];

  protected readonly out: string;
  protected readonly desk: WindowsDesk;
  protected readonly page = new PackagedPage(WindowsAppRun.port);
  readonly #name: string;
  readonly #problems: string[] = [];

  constructor(name: string) {
    this.#name = name;
    this.out = path.join(Bun.env.RUNNER_TEMP ?? ".", name);
    this.desk = new WindowsDesk(this.out);
  }

  /** The installed program's file; empty until it is installed. */
  protected abstract get program(): string;
  /** Makes what a person installs and answers its file. */
  protected abstract build(): Promise<string>;
  protected abstract install(file: string): Promise<void>;
  /** The steps with the installed app, its removal the last. */
  protected abstract use(): Promise<void>;
  /** Starts the app as a person does. */
  protected abstract launch(): Promise<void>;

  async run(): Promise<number> {
    if (process.platform !== "win32" || !Bun.env.GITHUB_ACTIONS)
      throw new Error("this installs an app and changes the user's settings: a hosted Windows runner only");
    await mkdir(this.out, { recursive: true });
    await this.step("the desktop", async () => {
      console.info(
        await this.desk.powershell(
          "(Get-CimInstance Win32_OperatingSystem).Caption + ' ' + [Environment]::OSVersion.Version",
        ),
      );
      console.info(await this.desk.meetPerson());
      await this.desk.person("picture", path.join(this.out, "screen-at-the-start.png"));
      await this.desk.closeFirstQuestions();
    });
    const file = await this.step("build", () => this.build(), 20);
    if (file) await this.step("install", () => this.install(file));
    if (this.program) await this.use();
    if (this.#problems.length) await this.desk.keepLogs();
    await this.desk.leave();
    for (const problem of this.#problems) console.error(`[${this.#name}] ${problem}`);
    console.info(`[${this.#name}] ${this.#problems.length ? "FAILED" : "passed"}`);
    return this.#problems.length ? 1 : 0;
  }

  protected async step<Result>(name: string, act: () => Promise<Result>, minutes = 6): Promise<Result | undefined> {
    const started = Date.now();
    console.info(`\n== ${name}`);
    const late = Promise.withResolvers<never>();
    const limit = setTimeout(() => {
      const waited = `the desktop with ${this.desk.doing}, the page with ${this.page.doing}`;
      late.reject(new Error(`no end after ${minutes} minutes. It last asked ${waited}`));
    }, minutes * 60_000);
    try {
      const result = await Promise.race([act(), late.promise]);
      console.info(`   ok (${((Date.now() - started) / 1000).toFixed(1)} s)`);
      return result;
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      console.error(`   FAILED: ${said}`);
      this.#problems.push(`${name}: ${said}`);
      const picture = path.join(this.out, `${name.replace(/\W+/g, "-")}.png`);
      await this.#tell("the picture", () => this.desk.person("picture", picture));
      await this.#tell("the windows", () => this.desk.person("windows"));
      await this.#tell("the processes of this run", () => this.desk.started());
      await this.#tell("the app, ended for the next step", () => this.#end());
      return undefined;
    } finally {
      clearTimeout(limit);
    }
  }

  async #tell(what: string, act: () => Promise<string>): Promise<void> {
    const said = await act().catch((error: unknown) => `none, ${error instanceof Error ? error.message : error}`);
    console.info(`   ${what}: ${said}`);
  }

  protected static expect(what: string, got: unknown, wanted: unknown): void {
    if (!Bun.deepEquals(got, wanted))
      throw new Error(`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
  }

  protected async processes(): Promise<number[]> {
    const found = await this.desk.powershell(
      `(Get-Process | Where-Object { $_.Path -eq '${this.program}' }).Id -join ','`,
    );
    return found.split(",").filter(Boolean).map(Number);
  }

  async #commandLines(): Promise<string> {
    return await this.desk.powershell(
      `(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${this.program}' }).CommandLine -join '; '`,
    );
  }

  async #kill(): Promise<void> {
    const running = await this.processes();
    if (running.length) await this.desk.powershell(`Get-Process -Id ${running.join(",")} | Stop-Process -Force`);
  }

  /** An app that no longer answers would fail every step after the one it stopped in. */
  async #end(): Promise<string> {
    const lines = await this.#commandLines();
    await this.#kill();
    return lines;
  }

  protected async answers(): Promise<void> {
    await until("the app's page over DevTools", () => this.page.isLoaded(), 60_000);
  }

  protected async quit(): Promise<void> {
    if ((await this.processes()).length === 0) return;
    await this.page.bridge("app", "exit").catch(() => undefined);
    await until("the app to quit", async () => (await this.processes()).length === 0, 15_000).catch(() => this.#kill());
  }

  protected async running(): Promise<void> {
    if ((await this.processes()).length === 0) await this.launch();
    await this.answers();
    await this.page.listen();
  }

  protected async hears(event: string, about: string): Promise<void> {
    const heard = async () =>
      (await this.page.seen()).some((seen) => seen.event === event && JSON.stringify(seen.data).includes(about));
    await until(`the page to hear ${event} of ${about}`, heard, 20_000);
  }

  /** The click of a notification, and no second one. */
  async #hearsClick(title: string, pressed: { actionId: string; text?: string } = { actionId: "tap" }): Promise<void> {
    await this.hears("action", title);
    await Bun.sleep(2_000);
    const clicks = (await this.page.seen()).filter(({ event, data }) => {
      return event === "action" && JSON.stringify(data).includes(title);
    });
    const heard = clicks.map(({ data }) => {
      const { actionId, text } = data as { actionId: string; text?: string };
      return { actionId, ...(text === undefined ? {} : { text }) };
    });
    WindowsAppRun.expect(`the clicks the page heard of "${title}"`, heard, [pressed]);
  }

  /** What a person does with the app's notifications, while it runs and after it quit. */
  protected async notifications(): Promise<void> {
    await this.step("a notification's click", () => this.#toastClick());
    await this.step("a notification's button", () => this.#toastButton());
    await this.step("an answer typed in a notification starts the closed app", () => this.#toastAnswers());
    await this.step("a notification's class, called as Windows calls it", () => this.#toastClass());
    await this.step("a notification's click starts the closed app", () => this.#toastStarts());
    await this.step("a reminder while the app is closed", () => this.#reminder());
  }

  protected async schedule(notifications: NotificationRequest[]): Promise<void> {
    await this.running();
    const permission = await this.page.ask("local-notifications", "requestPermission");
    console.info(`   permission: ${JSON.stringify(permission)}`);
    //? What a failed step left behind would stand above this one's, or hide it in a group.
    await this.page.ask("local-notifications", "removeAllDelivered", {});
    await this.page.ask("local-notifications", "schedule", normalizeSchedule({ notifications }, Date.now()));
  }

  async #listed(list: "getPending" | "getDelivered"): Promise<number[]> {
    const { notifications } = await this.page.ask<{ notifications: { id: number }[] }>("local-notifications", list, {});
    return notifications.map(({ id }) => id);
  }

  protected async notify(id: number, title: string, buttons?: NotificationButtons): Promise<void> {
    await this.schedule([{ id, title, body: "from the installed app", ...(buttons ? { buttons } : {}) }]);
    await until("the notification in the notification center", async () =>
      (await this.#listed("getDelivered")).includes(id),
    );
  }

  async #toastClick(): Promise<void> {
    const title = "Clicked while it runs";
    await this.notify(11, title);
    const before = await this.processes();
    console.info(`   ${await this.desk.person("click", title)}`);
    await this.#hearsClick(title);
    WindowsAppRun.expect("the running app", await this.processes(), before);
  }

  async #toastButton(): Promise<void> {
    const title = "Muted while it runs";
    await this.notify(17, title, WindowsAppRun.#buttons);
    const before = await this.processes();
    console.info(`   ${await this.desk.person("press", title, "Mute")}`);
    await this.#hearsClick(title, { actionId: "mute" });
    WindowsAppRun.expect("the running app", await this.processes(), before);
  }

  async #toastAnswers(): Promise<void> {
    const title = "Answered after it quit";
    await this.notify(18, title, WindowsAppRun.#buttons);
    await this.quit();
    WindowsAppRun.expect("the closed app's processes", await this.processes(), []);
    console.info(`   ${await this.desk.person("press", title, "Reply=On my way")}`);
    await this.answers();
    await this.page.listen();
    await this.#hearsClick(title, { actionId: "reply", text: "On my way" });
  }

  /** The class without a banner: what is left to find when Windows shows none on a runner. */
  async #toastClass(): Promise<void> {
    const clsid = toastActivator(WindowsAppRun.app.id);
    const launch = (title: string) =>
      JSON.stringify({
        id: "12",
        title,
        body: "",
        data: null,
        at: null,
        every: null,
        next: null,
        date: null,
        ours: true,
      });
    await this.running();
    const before = await this.processes();
    await this.desk.person("callToastClass", clsid, launch("Called while it runs"));
    await this.hears("action", "Called while it runs");
    WindowsAppRun.expect("the running app", await this.processes(), before);
    await this.quit();
    await this.desk.person("callToastClass", clsid, launch("Called while it is closed"));
    await this.answers();
    await this.page.listen();
    await this.hears("action", "Called while it is closed");
  }

  async #toastStarts(): Promise<void> {
    const title = "Clicked after it quit";
    await this.notify(13, title);
    await this.quit();
    await this.#clickStarts(title);
  }

  async #clickStarts(title: string): Promise<void> {
    WindowsAppRun.expect("the closed app's processes", await this.processes(), []);
    console.info(`   ${await this.desk.person("click", title)}`);
    await this.answers();
    console.info(`   Windows started ${await this.#commandLines()}`);
    await this.page.listen();
    await this.#hearsClick(title);
  }

  /** Two for one time, of which one is cancelled: the other comes with nobody but Windows to show it. */
  async #reminder(): Promise<void> {
    const title = "Reminded after it quit";
    const at = Date.now() + 60_000;
    await this.schedule([
      { id: 14, title, at },
      { id: 15, title: "Cancelled before it quit", at },
      { id: 16, title: "Reminded while nobody looked", at },
    ]);
    await this.page.ask("local-notifications", "cancel", { ids: [15] });
    await this.quit();
    if (Date.now() >= at) throw new Error("the app took until the reminder's time to quit");
    await Bun.sleep(at + 10_000 - Date.now());
    await this.#clickStarts(title);
    //? The clicked one leaves the notification center. The other says that Windows showed it, and the app not again.
    WindowsAppRun.expect("what is pending", await this.#listed("getPending"), []);
    const delivered = await this.#listed("getDelivered");
    WindowsAppRun.expect(
      "the reminders in the notification center",
      delivered.filter((id) => id >= 14),
      [16],
    );
  }
}
