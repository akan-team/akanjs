// The buttons, groups, pictures and sounds of local notifications on an emulator, pressed in its notification shade as a
// person does:
//
//   bun scripts/vm/android-notices-check.ts [avd]
//
//   a button while the app runs             the page hears it once, and the notification goes
//   two of one group, one taken away, the   the line Android keeps for the group goes with the last of them
//   other shown again in another group
//   an answer typed after the app's process  starts the app, which hears button and text once, also when it is opened
//   ended                                   again from its own task
//   a tap on one with buttons               "tap", and none of its buttons counts any more
//   the sample's own, with an address       its picture, drawn by the page, and the channel of its sound
//   a picture whose time comes after the    the picture, and no file of it is left
//   app's process ended
//   a sound an update dropped, though its    the usual channel, and no file of the one that was cancelled
//   channel is there; a picture cancelled
//   another app's intent                    nothing
// An emulator that already runs is used, and left on. ANDROID_SERIAL names one of several.

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { androidTools } from "../../packages/cli/src/platforms/android.ts";
import type { NotificationRequest } from "../../plugins/local-notifications/src/index.ts";
import { normalizeSchedule } from "../../plugins/local-notifications/src/schedule.ts";

const appId = "com.akanjs.sample";
const activity = `${appId}/com.akanjs.runtime.AkanNativeActivity`;
const sample = resolve(import.meta.dir, "../../examples/sample");
const { adb } = androidTools();
const step = (text: string) => console.info(`\n== ${text}`);
const sh = (...command: string[]) =>
  Bun.spawnSync([adb, "shell", ...command], { timeout: 60_000 })
    .stdout.toString()
    .trim();
const until = async <T>(what: string, look: () => Promise<T | undefined | false> | T | undefined | false) => {
  for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(300)) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`no ${what} within 30 s`);
};
const pid = () => sh("pidof", appId).split(" ")[0] ?? "";

const evaluate = async (expression: string): Promise<string> => {
  const forward = Bun.spawnSync([adb, "forward", "tcp:0", `localabstract:webview_devtools_remote_${pid()}`]);
  const port = forward.stdout.toString().trim();
  try {
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(pages[0]?.webSocketDebuggerUrl ?? "");
    const { promise, resolve: done, reject } = Promise.withResolvers<string>();
    socket.onmessage = ({ data }) => String(data).startsWith('{"id":1,') && done(String(data));
    socket.onerror = () => reject(new Error(`the inspector on port ${port} does not answer`));
    socket.onopen = () =>
      socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true } }));
    const answer = await Promise.race([promise, Bun.sleep(20_000).then(() => "{}")]);
    socket.close();
    return (JSON.parse(answer) as { result?: { result?: { value?: string } } }).result?.result?.value ?? "";
  } finally {
    Bun.spawnSync([adb, "forward", "--remove", `tcp:${port}`]);
  }
};
const ask = async (method: string, args: unknown = {}) => {
  const request = JSON.stringify({ v: 1, plugin: "local-notifications", method, args });
  const answer = await evaluate(
    `((rt) => rt.transport.send({ ...${request}, id: ++rt.nextId }).then(JSON.stringify))(__AKAN_NATIVE__.__runtime)`,
  );
  const { ok, error } = JSON.parse(answer) as { ok: boolean; error?: { code: string; message: string } };
  if (!ok) throw new Error(`${method}: ${error?.code} ${error?.message}`);
};
/** What the sample's card says of the notifications its page heard, without the time before each line. */
const heard = async () => {
  const lines = await evaluate(
    `JSON.stringify([...document.querySelectorAll(".log li")].map((line) => line.textContent))`,
  ).catch(() => "");
  return (JSON.parse(lines || "[]") as string[])
    .map((line) => line.slice(line.search(/(tap|reply|mute|other) #/)))
    .filter((line) => /^(tap|reply|mute|other) #/.test(line));
};
const start = async () => {
  sh("am", "start", "-W", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-n", activity);
  await loaded();
};
/** The page listens once the tab with the notifications is open: until then the app holds what was pressed. */
const loaded = () =>
  until("tab with the notifications", async () => {
    const heading = `[...document.querySelectorAll("h2")].some((it) => it.textContent === "local-notifications")`;
    const link = `[...document.querySelectorAll("a")].find((it) => it.textContent === "Hooks")?.click()`;
    return (await evaluate(`${heading} ? "open" : (${link}, "")`).catch(() => "")) === "open";
  });
/** As Android ends an app it needs the memory of, which it does only to one it counts as behind by now. */
const end = async () => {
  sh("input", "keyevent", "KEYCODE_HOME");
  await until("end of the process", () => {
    sh("am", "kill", appId);
    return pid() === "";
  });
};
/** Heard once: what comes twice comes at once. */
const expectHeard = async (expected: string[]) => {
  if (expected.length) await until(`"${expected[0]}"`, async () => (await heard()).includes(expected[0] ?? ""));
  await Bun.sleep(2_000);
  const lines = await heard();
  console.info(`  heard ${JSON.stringify(lines)}`);
  if (!Bun.deepEquals(lines, expected)) throw new Error(`not ${JSON.stringify(expected)}`);
};

const buttons: NotificationRequest["buttons"] = [
  { id: "reply", title: "Reply", input: true },
  { id: "mute", title: "Mute" },
];
const show = async (...notifications: Omit<NotificationRequest, "buttons">[]) => {
  await ask(
    "schedule",
    normalizeSchedule({ notifications: notifications.map((one) => ({ ...one, buttons })) }, Date.now()),
  );
  await until("notification", () => notifications.every(({ id }) => shown().includes(`|${id}`)));
};
/** The app's notifications that Android holds, as tag|id. */
const shown = () =>
  [
    ...sh("dumpsys", "notification", "--noredact").matchAll(
      /NotificationRecord\(\S+ pkg=(\S+) user=\S+ id=(-?\d+) tag=(\S+)/g,
    ),
  ]
    .filter(([, name]) => name === appId)
    .map(([, , id, tag]) => `${tag === "null" ? "" : tag}|${id}`);
/** What Android holds of the app's only notification, beside the line of its group. */
const looks = () => {
  const [, ...records] = sh("dumpsys", "notification", "--noredact").split("NotificationRecord(");
  const record = records.find((text) => /^\S+ pkg=(\S+) .* tag=null /.exec(text)?.[1] === appId) ?? "";
  return {
    channel: /\bchannel=(\S+)/.exec(record)?.[1] ?? "",
    hasPicture: /android\.picture(Icon)?=(?!null)\S/.test(record),
    hasSmallOne: /android\.largeIcon=(?!null)\S/.test(record),
  };
};
const expectLooks = (expected: ReturnType<typeof looks>) => {
  const seen = looks();
  console.info(`  Android holds ${JSON.stringify(seen)}`);
  if (!Bun.deepEquals(seen, expected)) throw new Error(`not ${JSON.stringify(expected)}`);
};
const pictureFiles = () =>
  sh("run-as", appId, "ls", "no_backup/akan-native.localNotifications").split(/\s+/).filter(Boolean);
const expectPictureFiles = (expected: string[]) => {
  if (!Bun.deepEquals(pictureFiles(), expected)) throw new Error(`files ${JSON.stringify(pictureFiles())}`);
  console.info(`  the app keeps the pictures ${JSON.stringify(expected)}`);
};
const expectShown = async (expected: string[]) => {
  await until(`tray of ${JSON.stringify(expected)}`, () => Bun.deepEquals(shown().sort(), expected.sort())).catch(
    (error) => {
      throw new Error(`${error}, but ${JSON.stringify(shown())}`);
    },
  );
  console.info(`  the tray holds ${JSON.stringify(expected)}`);
};

interface Seen {
  text: string;
  says: string;
  x: number;
  y: number;
}
const screen = (): Seen[] => {
  sh("uiautomator", "dump", "/data/local/tmp/notices.xml");
  return [...sh("cat", "/data/local/tmp/notices.xml").matchAll(/<node [^>]*>/g)].map(([node]) => {
    const of = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? "";
    const [left = 0, top = 0, right = 0, bottom = 0] = (of("bounds").match(/\d+/g) ?? []).map(Number);
    return { text: of("text"), says: of("content-desc"), x: (left + right) / 2, y: (top + bottom) / 2 };
  });
};
const press = async (what: string, isIt: (seen: Seen) => boolean) => {
  await until(what, () => {
    const found = screen();
    const it = found.find(isIt);
    if (it) sh("input", "tap", String(it.x), String(it.y));
    //? Only the first notification is open by itself.
    const arrow = it ? undefined : found.find(({ says }) => says === "Expand");
    if (arrow) sh("input", "tap", String(arrow.x), String(arrow.y));
    return it;
  });
};
const openShade = async () => {
  sh("cmd", "statusbar", "expand-notifications");
  await Bun.sleep(1_200);
};

const device = process.env.ANDROID_SERIAL;
const [, , avd] = process.argv;
const target = device ? ["--device", device] : avd ? ["--avd", avd] : [];
const running = Bun.spawnSync([adb, "devices"], { timeout: 60_000 }).stdout.toString().includes("emulator-");
try {
  step("build, boot and install");
  const cli = ["bun", resolve(import.meta.dir, "../../packages/cli/src/index.ts")];
  const run = Bun.spawn([...cli, "run", "android", "--headless", ...target], {
    cwd: sample,
    stdout: "pipe",
    stderr: "inherit",
  });
  let output = "";
  const timer = setTimeout(() => run.kill(), 600_000);
  for await (const chunk of run.stdout) {
    output += new TextDecoder().decode(chunk);
    if (/(launched|running) \S+, logs below/.test(output)) break;
  }
  clearTimeout(timer);
  run.kill();
  const built = join(sample, ".akan", "native", "build", "android");
  const apk = join(built, readdirSync(built).find((name) => name.endsWith(".apk")) ?? "");
  Bun.spawnSync([adb, "uninstall", appId], { timeout: 60_000 });
  const install = Bun.spawnSync([adb, "install", "-g", apk], { timeout: 120_000 });
  if (install.exitCode !== 0) throw new Error(`cannot install ${apk}:\n${output}${install.stderr.toString()}`);
  await start();

  step("a button while the app runs");
  await show({ id: 1, title: "Pressed while it runs", data: { chat: 1 } });
  await openShade();
  await press("Mute", ({ text }) => text === "Mute");
  await expectHeard(['mute #1 "Pressed while it runs" {"chat":1}']);
  await expectShown([]);

  step("two of one group, one taken away and one in another group");
  await show({ id: 2, title: "First", group: "chat-7" }, { id: 3, title: "Second", group: "chat-7" });
  await expectShown(["|2", "|3", "akan.group.chat-7|0"]);
  await ask("removeDelivered", { ids: [2] });
  await expectShown(["|3", "akan.group.chat-7|0"]);
  await show({ id: 3, title: "Second", group: "chat-8" });
  await expectShown(["|3", "akan.group.chat-8|0"]);
  await ask("removeAllDelivered");
  await expectShown([]);

  step("an answer typed after the app's process ended");
  await show({ id: 4, title: "Answered after it ended", group: "chat-7" });
  await end();
  await openShade();
  await press("Reply", ({ text }) => text === "Reply");
  await Bun.sleep(1_200);
  sh("input", "text", "On%smy%sway");
  await press("the arrow that sends", ({ says }) => says === "Send");
  await until("process", pid);
  await loaded();
  await expectHeard(['reply #4 "Answered after it ended" {}: On my way']);
  await expectShown([]);
  await end();
  await start();
  await expectHeard([]);

  step("a tap on one with buttons");
  await show({ id: 5, title: "Tapped", group: "chat-7" });
  await openShade();
  await press("the title", ({ text }) => text === "Tapped");
  await expectHeard(['tap #5 "Tapped" {}']);
  await expectShown([]);

  step("the sample's own, with an address and a sound");
  await evaluate(`[...document.querySelectorAll("button")].find((it) => it.textContent === "Notify in 5 s").click()`);
  await until("notification", () => shown().length === 2);
  expectLooks({ channel: "akan.sound.ding", hasPicture: true, hasSmallOne: true });
  expectPictureFiles([]);
  await ask("removeAllDelivered");
  await expectShown([]);

  step("a picture whose time comes after the app's process ended");
  const png = await Bun.file(join(sample, "public", "tray.png")).bytes();
  const imageUrl = `data:image/png;base64,${png.toBase64()}`;
  const later = (id: number, extra: Record<string, unknown>) => ({
    id,
    title: "Later",
    body: "",
    at: Date.now() + 9_000,
    ...extra,
  });
  await ask("schedule", {
    notifications: [later(7, { imageUrl, sound: "ding" }), later(8, { imageUrl, at: Date.now() + 3_600_000 })],
  });
  expectPictureFiles(["7", "8"]);
  await end();
  await expectShown(["|7"]);
  expectLooks({ channel: "akan.sound.ding", hasPicture: true, hasSmallOne: true });
  expectPictureFiles(["8"]);

  step("a sound the app has no more, and a picture that was cancelled");
  await start();
  await ask("cancel", { ids: [8] });
  await ask("removeAllDelivered");
  expectPictureFiles([]);
  // As an update leaves it: Android keeps the channel of a sound the app dropped, and would play nothing from it.
  await ask("createChannel", { id: "akan.sound.gone", name: "Notifications (gone)" });
  await ask("schedule", { notifications: [{ id: 9, title: "Plain", body: "", at: Date.now(), sound: "gone" }] });
  await expectShown(["|9"]);
  expectLooks({ channel: "default", hasPicture: false, hasSmallOne: false });
  await ask("removeAllDelivered");

  step("another app's intent");
  const forged = JSON.stringify(JSON.stringify({ id: 6, title: "Forged", body: "" }));
  const extras = ["tap", "button", "token"].flatMap((name, i) => [
    "--es",
    `akan-native.ln.${name}`,
    [forged, "reply", "made-up"][i] ?? "",
  ]);
  sh("am", "start", "-W", "-n", activity, ...extras);
  await expectHeard([]);

  console.info("\nandroid-notices-check: passed");
} finally {
  if (!running) Bun.spawnSync([adb, "emu", "kill"], { timeout: 60_000 });
}
