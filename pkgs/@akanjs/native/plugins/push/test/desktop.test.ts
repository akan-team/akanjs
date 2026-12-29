// The shell is scripted and the key's store is in memory: nothing is shown on this computer, no permission is asked and
// no Keychain is read.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopModuleProblems, pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { createLifecycle } from "../../../packages/desktop/src/lifecycle.ts";
import type { NativeRequest } from "../../../packages/desktop/src/notifications.ts";
import type { SecretStore } from "../../../packages/desktop/src/secretStore.ts";
import { createServerStatus } from "../../../packages/desktop/src/server.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import { dialServer, PushConnection, TIMING, type Timing } from "../src/connection.ts";
import { createDesktopPush } from "../src/desktop.ts";
import { PushServer } from "./push-server.fixture.ts";

//? A tick three ticks late counts as a sleep of the computer, so a stall of the machine has to stay under that.
const FAST: Timing = { firstWaitMs: 30, longestWaitMs: 120, stableMs: 1_500, tickMs: 200, pingMs: 60, answerMs: 1_000 };
const ADDRESS = { url: "wss://push.test/api/ws", userId: "user-1" };

const until = async (holds: () => unknown, what = "a state") => {
  for (const from = Date.now(); Date.now() - from < 10_000;) {
    if (holds()) return;
    await Bun.sleep(5);
  }
  throw new Error(`waited in vain for ${what}`);
};

class MemorySecrets implements SecretStore {
  readonly values = new Map<string, string>();
  get = async (name: string) => this.values.get(name) ?? null;
  set = async (name: string, value: string) => void this.values.set(name, value);
  remove = (name: string) => void this.values.delete(name);
  keys = async () => [...this.values.keys()];
  clear = () => this.values.clear();
}

interface Item {
  id: string;
  title: string;
  body: string;
  data: string;
}

/** The computer: its notification center, its secret store and the app's folder outlive a run of the app. */
class Computer {
  readonly dir = mkdtempSync(join(tmpdir(), "akan-push-"));
  readonly secrets = new MemorySecrets();
  readonly center = new Map<string, Item>();
  /** Everything ever put on the screen, in order. */
  readonly banners: string[] = [];
  beforeShown: (() => unknown) | null = null;
  status = 2;

  answer = async (op: string, args: Record<string, unknown> = {}) => {
    if (op === "notify.status") return { status: this.status };
    if (op === "notify.delivered") return [...this.center.values()].map((item) => Computer.requestOf(item));
    if (op === "notify.removeDelivered") for (const id of args.ids as string[]) this.center.delete(id);
    if (op !== "notify.add") return null;
    //? The shell's own rule: native/desktop/src/notify_id.rs.
    if ((args.items as Item[]).some(({ id }) => !id || id.length > 64 || !Number.isNaN(Number(id))))
      throw new AkanNativeError("INVALID_ARGS", "id must be an integer or a text");
    if (this.status !== 2) throw new Error("scheduling failed");
    await this.beforeShown?.();
    for (const item of args.items as Item[]) {
      this.center.set(item.id, item);
      this.banners.push(item.title);
    }
    return null;
  };

  static requestOf({ id, title, body, data }: Item): NativeRequest {
    return { id, title, body, data, at: 0, every: null, next: null, date: 1, ours: true };
  }
}

const quits: (() => Promise<void>)[] = [];

interface RunOptions {
  isDev?: boolean;
  timing?: Timing;
  now?: () => number;
  platform?: NodeJS.Platform;
  /** What the build says of the app's servers. */
  serverOrigins?: string[];
  /** The address of the server the app carries, for one that does. */
  carried?: string;
}

const carriedServer = (url: string) => {
  const { status, setUrl } = createServerStatus();
  setUrl(url);
  return status;
};

/** One run of the app on a computer. */
const run = (
  computer: Computer,
  server: PushServer,
  {
    isDev = false,
    timing = FAST,
    now = Date.now,
    platform = "darwin",
    serverOrigins = ["https://push.test"],
    carried,
  }: RunOptions = {},
) => {
  const plugin = createDesktopPush({
    secrets: computer.secrets,
    platform,
    connection: {
      timing,
      now,
      dial: (_url, headers) => dialServer(`ws://localhost:${server.port}/`, headers),
    },
  });
  const lifecycle = createLifecycle({
    quitOnLastWindowClosed: true,
    exit: () => undefined,
    cancelSessionEnd: () => undefined,
    hideWindow: async () => undefined,
  });
  const host = fakeHost(plugin, computer.answer, undefined, {
    appDataDir: computer.dir,
    dev: isDev,
    lifecycle,
    serverOrigins,
    server: carried ? carriedServer(carried) : null,
  });
  const quit = async () => await lifecycle.quit(0);
  quits.push(quit);
  const ask = async (method: string, args?: unknown, window = 1) => {
    const answer = await host.call(method, args, window);
    return answer.ok ? (answer.result ?? "done") : answer.error.code;
  };
  const listen = async (event: string, window = 1) => await host.call("$listen", { event }, window);
  const heard = (event: string) => host.emitted.filter((each) => each.event === event).map(({ data }) => data);
  const badges = () => host.shell.filter(({ op }) => op === "dock.setBadge").map(({ args }) => args?.label);
  /** What a signed-in page does: registers, has the server store the token, and connects. */
  const signIn = async (address = ADDRESS) => {
    const { token } = (await ask("register")) as { token: string };
    server.devices.set(address.userId, token);
    expect(await ask("connect", address)).toBe("done");
    await until(() => server.joined.length, "the connection");
    return token;
  };
  return { ...host, ask, listen, heard, badges, signIn, quit, boot: () => host.fire("init", {}) };
};

describe("push on a desktop", () => {
  let server: PushServer;
  let computer: Computer;

  beforeEach(() => {
    server = new PushServer().start();
    computer = new Computer();
  });
  afterEach(async () => {
    await Promise.all(quits.splice(0).map(async (quit) => await quit()));
    await server.stop();
  });

  test("the manifest gives connect and revoked to desktops alone, and the module has them", async () => {
    const plugin = { spec: "push", dir: join(import.meta.dir, ".."), manifest: manifest as never };
    const phone = {
      methods: ["checkPermission", "requestPermission", "register", "unregister", "setForegroundPresentation"],
      events: ["token", "received", "action"],
    };
    expect(pluginDecls([plugin], "ios")).toEqual({ push: phone });
    expect(pluginDecls([plugin], "android")).toEqual({ push: phone });
    for (const platform of ["macos", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({
        push: { methods: [...phone.methods, "connect"], events: [...phone.events, "revoked"] },
      });
    expect(await desktopModuleProblems(plugin)).toEqual([]);
  });

  describe("the key", () => {
    test("register answers the hash alone, the same one until it is given up", async () => {
      const app = run(computer, server);
      const token = (await app.ask("register")) as { token: string };
      const key = computer.secrets.values.get("key") ?? "";
      expect(key).toMatch(/^[\w-]{43}$/);
      expect(token).toEqual({
        token: createHash("sha256").update(key).digest("hex"),
        provider: "akan",
        platform: "macos",
      } as never);
      const again = await Promise.all([app.ask("register"), app.ask("register")]);
      expect(again).toEqual([token, token]);
      expect(await app.ask("unregister")).toBe("done");
      expect(computer.secrets.values.size).toBe(0);
      expect(await app.ask("register")).not.toEqual(token);
    });

    test("register takes the buttons a page names for its phones, and says it draws none", async () => {
      const app = run(computer, server);
      const token = await app.ask("register", {
        buttons: [{ name: "chat", buttons: [{ id: "reply", title: "Reply" }] }],
      });
      expect(token).toEqual({ token: expect.stringMatching(/^[0-9a-f]{64}$/), provider: "akan", platform: "macos" });
    });

    test("reaches the server's handshake and nothing else: no page, no log, no file, no frame", async () => {
      const logs = (["info", "warn", "error", "log"] as const).map((level) => spyOn(console, level));
      const app = run(computer, server);
      for (const event of ["token", "received", "revoked", "action"]) await app.listen(event);
      const token = await app.signIn();
      const key = computer.secrets.values.get("key") ?? "";
      server.send({ title: "Salary", body: "12,000", url: "/pay" });
      await until(() => server.confirmed.length === 1);
      await server.stop();
      await Bun.sleep(60);
      server.start();
      await until(() => server.joined.length, "the connection");
      server.signOut("user-1");
      await until(() => app.heard("revoked").length);
      const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
      for (const log of logs) log.mockRestore();
      expect(server.bearers).toContain(key);
      expect(logged).toContain("[akan-native] push:");
      for (const secret of [key, token, "Salary", "12,000"]) expect(logged).not.toContain(secret);
      expect(JSON.stringify([app.emitted, app.shell, server.frames])).not.toContain(key);
      for (const file of readdirSync(computer.dir))
        expect(readFileSync(join(computer.dir, file), "utf8")).not.toContain(key);
    });

    test("is never shown to a second server: the app gets another one, and the page its token", async () => {
      const app = run(computer, server, { serverOrigins: ["https://push.test", "https://team.test"] });
      await app.listen("token");
      const token = await app.signIn();
      const key = computer.secrets.values.get("key");
      const elsewhere = { url: "wss://team.test/api/ws", userId: "user-9" };
      expect(await app.ask("connect", elsewhere)).toBe("NOT_ALLOWED");
      expect(computer.secrets.values.get("key")).not.toBe(key);
      expect(app.heard("token")).toMatchObject([{ provider: "akan", platform: "macos" }]);
      expect(app.heard("token")).not.toMatchObject([{ token }]);
      await until(() => !server.sockets.size);
      await app.signIn(elsewhere);
      expect(new Set(server.bearers)).toEqual(new Set([key ?? "", computer.secrets.values.get("key") ?? ""]));
    });

    test("a token that changed while no page listened goes to the first that does, once", async () => {
      const app = run(computer, server, {
        serverOrigins: ["https://push.test", "https://team.test", "https://other.test"],
      });
      await app.signIn();
      const connect = async (host: string) =>
        await app.ask("connect", { url: `wss://${host}/api/ws`, userId: "user-9" });
      expect(await connect("team.test")).toBe("NOT_ALLOWED");
      expect(await connect("team.test")).toBe("done");
      expect(await connect("other.test")).toBe("NOT_ALLOWED");
      const latest = createHash("sha256")
        .update(computer.secrets.values.get("key") ?? "")
        .digest("hex");
      await app.listen("token");
      await app.listen("token", 2);
      expect(app.heard("token")).toMatchObject([{ token: latest }]);
    });

    test("goes to a server on https alone, but for one on this computer or a debug build", async () => {
      const app = run(computer, server);
      await app.ask("register");
      for (const url of ["ws://10.0.0.8/api/ws", "https://push.test", "wss://a:b@push.test/ws", "nonsense", undefined])
        expect(await app.ask("connect", { url, userId: "user-1" })).toBe("INVALID_ARGS");
      expect(await app.ask("connect", { ...ADDRESS, userId: "" })).toBe("INVALID_ARGS");
      expect(server.bearers).toEqual([]);
      const carrying = run(new Computer(), server, { carried: "http://localhost:1" });
      await carrying.ask("register");
      expect(await carrying.ask("connect", { url: "ws://localhost:1/ws", userId: "user-1" })).toBe("done");
      const debug = run(new Computer(), server, { isDev: true, serverOrigins: ["http://10.0.0.8"] });
      await debug.ask("register");
      expect(await debug.ask("connect", { url: "ws://10.0.0.8/api/ws", userId: "user-1" })).toBe("done");
    });

    test("goes to the servers of the app's config, and a refusal names the setting", async () => {
      const app = run(computer, server, { serverOrigins: ["https://push.test", "https://*.team.test"] });
      const token = (await app.ask("register")) as { token: string };
      server.devices.set("user-1", token.token);
      const connect = async (url: string) => (await app.call("connect", { url, userId: "user-1" })) as unknown;
      for (const host of ["other.test", "push.test:8443", "push.test.other.test", "team.test", "a.b.team.test"])
        expect(await connect(`wss://${host}/api/ws`)).toMatchObject({
          ok: false,
          error: {
            code: "NOT_ALLOWED",
            message: `${host} is not a server of this app: native.allowedServerOrigins in akan.config.ts lists those beside the one a build calls`,
          },
        });
      expect(await connect("ws://localhost:8282/api/ws")).toMatchObject({ error: { code: "NOT_ALLOWED" } });
      expect(server.bearers).toEqual([]);
      expect(await app.ask("register")).toEqual(token);
      expect(await connect("wss://seoul.team.test/api/ws")).toMatchObject({ ok: true });
      await until(() => server.joined.length);
    });

    test("goes to the server the app carries at its own port, and in a debug build to one of this computer", async () => {
      const connect = async (options: RunOptions, url: string) => {
        const app = run(new Computer(), server, { serverOrigins: [], ...options });
        await app.ask("register");
        return await app.ask("connect", { url, userId: "user-1" });
      };
      const carried = "http://127.0.0.1:50123";
      expect(await connect({ carried }, "ws://127.0.0.1:50123/api/ws")).toBe("done");
      expect(await connect({ carried }, "ws://127.0.0.1:50124/api/ws")).toBe("NOT_ALLOWED");
      expect(await connect({}, "ws://127.0.0.1:50123/api/ws")).toBe("NOT_ALLOWED");
      expect(await connect({ isDev: true }, "ws://localhost:8282/api/ws")).toBe("done");
      expect(await connect({ isDev: true }, "wss://other.test/api/ws")).toBe("NOT_ALLOWED");
    });

    test("a page that connects before it registered is told so", async () => {
      expect(await run(computer, server).ask("connect", ADDRESS)).toBe("NOT_FOUND");
    });

    test("a debug build keeps a registration of its own", async () => {
      await run(computer, server, { isDev: true }).signIn();
      expect(existsSync(join(computer.dir, "push-debug.json"))).toBe(true);
      expect(existsSync(join(computer.dir, "push.json"))).toBe(false);
    });
  });

  describe("a message", () => {
    test("is shown, told to the page and confirmed; the same tag replaces what is on the screen", async () => {
      const app = run(computer, server);
      await app.listen("received");
      await app.signIn();
      server.send({
        title: "Order 4",
        subtitle: "Table 4",
        body: "2 coffees",
        url: "/order/4",
        tag: "order-4",
        badge: 2,
      });
      server.send({ title: "Order 4, paid", url: "/order/4", tag: "order-4", badge: 0 });
      server.send({ title: "Mail" });
      await until(() => server.confirmed.length === 3);
      expect(computer.banners).toEqual(["Order 4", "Order 4, paid", "Mail"]);
      expect([...computer.center.values()].map(({ title }) => title)).toEqual(["Order 4, paid", "Mail"]);
      expect([...computer.center.keys()].every((id) => id.startsWith("push-") && id.length <= 64)).toBe(true);
      expect(app.badges()).toEqual(["2", null]);
      expect(app.heard("received")[0]).toEqual({
        id: "m-0001",
        title: "Order 4",
        body: "Table 4\n2 coffees",
        data: { url: "/order/4", tag: "order-4", badge: 2 },
      });
      expect(server.waiting).toEqual([]);
    });

    test("with a number alone sets the badge and shows nothing", async () => {
      const app = run(computer, server);
      await app.signIn();
      server.send({ badge: 5 });
      await until(() => server.confirmed.length === 1);
      expect(computer.banners).toEqual([]);
      expect(app.badges()).toEqual(["5"]);
    });

    test("that nothing could show is confirmed all the same: it must not come back forever", async () => {
      computer.status = 1;
      const app = run(computer, server);
      await app.signIn();
      server.send({ title: "Muted" });
      await until(() => server.confirmed.length === 1);
      expect(computer.banners).toEqual([]);
    });

    test("with the app in front follows what its page asked for, and shows again once it is behind", async () => {
      const app = run(computer, server);
      await app.listen("received");
      await app.signIn();
      const front = (window: number, value: boolean) => app.fire("window", { event: "focused", window, value });
      front(1, true);
      server.send({ title: "unasked", badge: 1 });
      await until(() => server.confirmed.length === 1);
      const except = { key: "url", values: ["/chat/1"] };
      await app.ask("setForegroundPresentation", { banner: true, list: true, badge: true, except }, 1);
      server.send({ title: "this room", url: "/chat/1" });
      server.send({ title: "another room", url: "/chat/2", badge: 2 });
      await until(() => server.confirmed.length === 3);
      front(1, false);
      server.send({ title: "this room, unseen", url: "/chat/1" });
      await until(() => server.confirmed.length === 4);
      expect(computer.banners).toEqual(["another room", "this room, unseen"]);
      expect(app.badges()).toEqual(["2"]);
      expect(app.heard("received")).toHaveLength(4);
    });

    test("is shown once, whether it comes twice, over a new connection or in another run of the app", async () => {
      const app = run(computer, server);
      await app.signIn();
      const sent = server.send({ title: "Once" });
      await until(() => server.confirmed.length === 1);
      server.send(sent);
      await until(() => server.confirmed.length === 2);
      server.waiting.push(sent);
      for (const ws of server.sockets) ws.terminate();
      await until(() => server.confirmed.length === 3);
      await app.quit();
      server.waiting.push(sent);
      const next = run(computer, server);
      next.boot();
      await until(() => server.confirmed.length === 4);
      expect(computer.banners).toEqual(["Once"]);
    });

    test("is not confirmed before it was shown: an app that quits in between shows it the next time", async () => {
      const app = run(computer, server);
      await app.signIn();
      let isAsked = false;
      computer.beforeShown = () => {
        isAsked = true;
        return new Promise(() => undefined);
      };
      server.send({ title: "Cut off" });
      await until(() => isAsked);
      await app.quit();
      expect(server.confirmed).toEqual([]);
      computer.beforeShown = null;
      run(computer, server).boot();
      await until(() => server.confirmed.length === 1);
      expect(computer.banners).toEqual(["Cut off"]);
    });

    test("that was shown as the app ended is found on the screen, not shown again", async () => {
      const app = run(computer, server);
      await app.signIn();
      let show: () => void = () => undefined;
      computer.beforeShown = () => new Promise<void>((resolve) => (show = resolve));
      const { messageId } = server.send({ title: "Just made it" });
      await until(
        () =>
          existsSync(join(computer.dir, "push.json")) &&
          readFileSync(join(computer.dir, "push.json"), "utf8").includes(messageId),
      );
      const file = readFileSync(join(computer.dir, "push.json"), "utf8");
      show();
      await until(() => server.confirmed.length === 1);
      await app.quit();
      //? As a killed app leaves it: on the screen, and not yet written down as shown.
      writeFileSync(join(computer.dir, "push.json"), file);
      server.waiting.push({ messageId, title: "Just made it" });
      run(computer, server).boot();
      await until(() => server.confirmed.length === 2);
      expect(computer.banners).toEqual(["Just made it"]);
    });

    test("shown while the connection was down is confirmed over the next one, by the next run of the app too", async () => {
      const app = run(computer, server);
      await app.signIn();
      server.isSilent = true;
      for (let idx = 1; idx <= 25; idx += 1) server.send({ title: `m${idx}` });
      await until(() => computer.banners.length === 25);
      await app.quit();
      expect(server.confirmed).toEqual([]);
      server.isSilent = false;
      run(computer, server).boot();
      await until(() => new Set(server.confirmed).size === 25);
      expect(computer.banners).toHaveLength(25);
      const asked = server.asked("confirmDesktopMessages").map(({ data }) => (data[2] as string[]).length);
      expect(Math.max(...asked)).toBeLessThanOrEqual(20);
    });

    test("quitting confirms what was shown before it goes", async () => {
      const app = run(computer, server);
      await app.signIn();
      let show: () => void = () => undefined;
      let isAsked = false;
      computer.beforeShown = () => {
        isAsked = true;
        return new Promise<void>((resolve) => (show = resolve));
      };
      server.send({ title: "Last" });
      await until(() => isAsked);
      const quitting = app.quit();
      show();
      await quitting;
      expect(server.confirmed).toEqual(["m-0001"]);
      await until(() => !server.sockets.size, "the end of the connection");
    });
  });

  describe("a click", () => {
    const click = (app: ReturnType<typeof run>, title: string) => {
      const item = [...computer.center.values()].find((each) => each.title === title);
      if (!item) throw new Error(`${title} is not on the screen`);
      app.fire("notification", { event: "action", notification: Computer.requestOf(item) });
    };

    test("goes to one page with the url it names, and waits for a page that is still loading", async () => {
      const app = run(computer, server);
      await app.signIn();
      server.send({ title: "Order 4", url: "/order/4" });
      await until(() => server.confirmed.length === 1);
      click(app, "Order 4");
      await app.listen("action", 1);
      await app.listen("action", 2);
      const action = { actionId: "tap", message: { id: "m-0001", title: "Order 4", data: { url: "/order/4" } } };
      expect(app.heard("action")).toEqual([action]);
      click(app, "Order 4");
      expect(app.emitted.filter(({ event }) => event === "action").map(({ windows }) => windows)).toEqual([[1], [2]]);
    });

    test("on a notification the app scheduled itself is left to local-notifications", async () => {
      const app = run(computer, server);
      await app.listen("action");
      const own = Computer.requestOf({ id: "7", title: "Reminder", body: "", data: "{}" });
      app.fire("notification", { event: "action", notification: own });
      expect(app.heard("action")).toEqual([]);
      expect(app.shell).toEqual([]);
    });
  });

  describe("the connection", () => {
    test("comes back after the server restarted, with what was sent meanwhile", async () => {
      const app = run(computer, server);
      await app.signIn();
      await server.stop();
      await Bun.sleep(80);
      server.waiting.push({ messageId: "meanwhile", title: "Meanwhile" });
      server.start();
      await until(() => server.confirmed.length === 1);
      expect(computer.banners).toEqual(["Meanwhile"]);
      expect(server.sockets.size).toBe(1);
    });

    test("is left for a new one when the server is gone without a word", async () => {
      const app = run(computer, server);
      await app.signIn();
      const [first] = server.sockets;
      server.isSilent = true;
      await until(() => server.bearers.length > 1, "another connection");
      server.isSilent = false;
      await until(() => server.joined.length && !server.sockets.has(first as never), "the new connection");
      expect(server.asked("__ping").length).toBeGreaterThan(0);
      expect(app.heard("revoked")).toEqual([]);
    });

    test("is asked after a sleep whether it still stands, and is made anew at once when it does not", async () => {
      //? Shorter than `pingMs`, after which any connection is asked.
      const sleepMs = 30_000;
      let sleptMs = 0;
      const timing = { ...FAST, firstWaitMs: 400, longestWaitMs: 60_000, pingMs: 60_000 };
      await run(computer, server, { timing, now: () => Date.now() + sleptMs }).signIn();
      sleptMs += sleepMs;
      await until(() => server.asked("__ping").length === 1, "the question after the first sleep");
      expect(server.bearers).toHaveLength(1);
      server.isSilent = true;
      sleptMs += sleepMs;
      await until(() => server.asked("__ping").length === 2, "the question after the second sleep");
      server.isSilent = false;
      await until(() => server.joined.length === 1 && server.bearers.length === 2, "the new connection");
    });

    test("ends for good when the person is signed out: the key goes, and the page is told once", async () => {
      const app = run(computer, server);
      await app.listen("revoked");
      const token = await app.signIn();
      server.send({ title: "Private" });
      await until(() => server.confirmed.length === 1);
      server.signOut("user-1");
      await until(() => app.heard("revoked").length);
      await Bun.sleep(100);
      expect(app.heard("revoked")).toEqual([{ token }]);
      expect(computer.secrets.values.size).toBe(0);
      expect(computer.center.size).toBe(0);
      expect(existsSync(join(computer.dir, "push.json"))).toBe(false);
      const tries = server.bearers.length;
      expect(tries).toBe(2);
      await Bun.sleep(150);
      expect(server.bearers.slice(tries)).toEqual([]);
      const next = run(computer, server);
      next.boot();
      await Bun.sleep(50);
      expect(server.bearers.slice(tries)).toEqual([]);
      await app.signIn();
      server.send({ title: "Welcome back" });
      await until(() => server.confirmed.length === 2);
    });

    test("ends when the server's guard is asked again and says no", async () => {
      const app = run(computer, server);
      await app.listen("revoked");
      await app.signIn();
      server.devices.clear();
      for (const ws of server.sockets) ws.send(JSON.stringify({ type: "auth", revokedRooms: ["room"] }));
      await until(() => app.heard("revoked").length);
      expect(computer.secrets.values.size).toBe(0);
    });

    test("a server that is only busy, broken or old takes nothing away", async () => {
      const app = run(computer, server);
      await app.listen("revoked");
      await app.signIn();
      for (const statusCode of [500, 503, 404]) {
        server.refusal = { statusCode };
        const tries = server.bearers.length;
        for (const ws of server.sockets) ws.terminate();
        await until(() => server.bearers.length > tries + 1, `another try after ${statusCode}`);
      }
      server.refusal = null;
      await until(() => server.joined.length);
      expect(app.heard("revoked")).toEqual([]);
    });

    test("waits as long as a refused budget says", async () => {
      await run(computer, server).signIn();
      server.refusal = { statusCode: 429, data: { seconds: 0.4 } };
      for (const ws of server.sockets) ws.terminate();
      await until(() => server.askedAt.length > 2);
      server.refusal = null;
      await until(() => server.joined.length);
      const [, refusedAt = 0, nextAt = 0] = server.askedAt;
      expect(nextAt - refusedAt).toBeGreaterThan(3 * FAST.longestWaitMs);
    });

    test("opens with the app and no page, but asks a page for a server of this computer", async () => {
      const app = run(computer, server);
      await app.signIn();
      await app.quit();
      const next = run(computer, server);
      expect(server.bearers).toHaveLength(1);
      next.boot();
      await until(() => server.joined.length === 1);
      await next.quit();

      const other = new Computer();
      const local = run(other, server, { carried: `http://localhost:${server.port}` });
      await local.signIn({ url: `ws://localhost:${server.port}/ws`, userId: "user-1" });
      await local.quit();
      const tries = server.bearers.length;
      const restarted = run(other, server, { carried: "http://localhost:9" });
      restarted.boot();
      await Bun.sleep(50);
      expect(server.bearers.slice(tries)).toEqual([]);
      expect(await restarted.ask("connect", { url: "ws://localhost:9/ws", userId: "user-1" })).toBe("done");
      await until(() => server.joined.length === 1);
    });

    test("a kept server that is none of the app's is dropped at the next start, and the next page starts over", async () => {
      const kept = { url: "wss://old.test/api/ws", userId: "user-1" };
      const earlier = run(computer, server, { serverOrigins: ["https://push.test", "https://old.test"] });
      const token = await earlier.signIn(kept);
      await earlier.quit();
      const earlierKeys = [...server.bearers];

      const app = run(computer, server);
      app.boot();
      await until(() => !computer.secrets.values.size);
      expect(readdirSync(computer.dir)).toEqual([]);
      expect(await app.signIn()).not.toBe(token);
      expect(server.bearers).toEqual([...earlierKeys, computer.secrets.values.get("key") ?? ""]);
    });

    test("a kept server of this computer stays for an app that carries one, and goes for another", async () => {
      const keepsToken = async (next: RunOptions) => {
        const other = new Computer();
        const earlier = run(other, server, { carried: "http://127.0.0.1:50123" });
        const token = await earlier.ask("register");
        await earlier.ask("connect", { url: "ws://127.0.0.1:50123/api/ws", userId: "user-1" });
        await earlier.quit();
        const app = run(other, server, next);
        app.boot();
        return Bun.deepEquals(await app.ask("register"), token);
      };
      expect(await keepsToken({ carried: "http://127.0.0.1:50999" })).toBe(true);
      expect(await keepsToken({})).toBe(false);
    });

    test("on Windows registers for a click that starts it, before it shows anything", async () => {
      const app = run(computer, server, { platform: "win32" });
      app.boot();
      await until(() => app.shell.length);
      expect(app.shell).toMatchObject([{ op: "notify.status", args: { app: { id: "dev.test" } } }]);
    });

    test("an app that never registered opens nothing and reads no key", async () => {
      const reads = spyOn(computer.secrets, "get");
      const app = run(computer, server);
      app.boot();
      await Bun.sleep(30);
      expect(server.bearers).toEqual([]);
      expect(reads).not.toHaveBeenCalled();
      expect(app.shell).toEqual([]);
      expect(readdirSync(computer.dir)).toEqual([]);
    });

    test("the next person on this computer gets a connection of their own, and none of the last one's messages", async () => {
      const app = run(computer, server);
      await app.signIn();
      server.send({ title: "For the first" });
      await until(() => server.confirmed.length === 1);
      await app.signIn({ ...ADDRESS, userId: "user-2" });
      expect(computer.center.size).toBe(0);
      await until(() => server.asked("desktopMessages").length === 2 && server.sockets.size === 1);
      expect(server.asked("desktopMessages").map(({ data }) => data[0])).toEqual(["user-1", "user-2"]);
    });
  });

  describe("the pauses", () => {
    const pausesOf = async (tries: number, random: () => number) => {
      const pauses: number[] = [];
      const real = globalThis.setTimeout;
      const timers = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms = 0) => {
        if (pauses.length === tries) return real(() => undefined, 0);
        pauses.push(ms);
        return real(run, 0);
      }) as never);
      const connection = new PushConnection({
        ...ADDRESS,
        key: "key",
        token: "token",
        random,
        dial: () => {
          throw new Error("no network");
        },
        onMessages: () => undefined,
        unconfirmed: () => [],
        onConfirmed: () => undefined,
        onEnded: () => undefined,
      });
      connection.start();
      while (pauses.length < tries) await new Promise((resolve) => real(resolve, 1));
      connection.stop();
      timers.mockRestore();
      return pauses;
    };

    test("grow to five minutes and are spread over their whole length", async () => {
      expect(await pausesOf(7, () => 1)).toEqual([10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000]);
      expect(await pausesOf(7, () => 0)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    });

    test("bring an office of a thousand back over ten seconds, not in one", () => {
      let state = 7;
      const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
      const perSecond = new Map<number, number>();
      for (let idx = 0; idx < 1_000; idx += 1) {
        const second = Math.floor((TIMING.firstWaitMs * (0.1 + 0.9 * random())) / 1_000);
        perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
      }
      expect(perSecond.size).toBe(9);
      expect(Math.max(...perSecond.values())).toBeLessThan(150);
    });
  });
});
