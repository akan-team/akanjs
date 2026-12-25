import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { TestFolders } from "@akanjs/devkit/test/testHelpers";

//? Builds an app of its own with updates on and seven releases of it, then runs each release on trial in this OS's
//? desktop shell: AKAN_DESKTOP_E2E=1 turns it on, and AKAN_DESKTOP_E2E_BUILD=0 reuses the last builds.
const enabled = process.env.AKAN_DESKTOP_E2E === "1";
const reuses = process.env.AKAN_DESKTOP_E2E_BUILD === "0";
const workspaceRoot = path.resolve(import.meta.dir, "../../../..");
const appName = "updatetrial";
const appId = "com.akanjs.updatetrial";
const appDir = path.join(workspaceRoot, "apps", appName);
const distDir = path.join(workspaceRoot, "dist/native", appName);
const keptDir = path.join(distDir, "e2e");
const platform = process.platform as "darwin" | "win32" | "linux";
const firstVersion = "1.0.0";
const versions = {
  broken: "1.1.0",
  hanging: "1.2.0",
  healthy: "1.3.0",
  outage: "1.4.0",
  guarded: "1.5.0",
  slow: "1.6.0",
  closed: "1.7.0",
};
type Release = keyof typeof versions;

interface ReportEvent {
  event: "downloaded" | "applied" | "confirmed" | "rolledBack" | "failed";
  reason: string | null;
  bundle: string;
}

interface PageState {
  version: string;
  bundle: string | null;
  trial: boolean;
  rolledBack: string | null;
  available?: boolean;
}

const until = async (check: () => boolean, what: string, timeout = 120_000) => {
  for (const started = Date.now(); !check(); await Bun.sleep(100))
    if (Date.now() - started > timeout) throw new Error(`${what} did not happen within ${timeout} ms`);
};

class UpdateFeed {
  readonly #server: Bun.Server<undefined>;
  channel: Release = "broken";
  reports: ReportEvent[] = [];
  pages: PageState[] = [];
  refused = 0;
  visits = 0;

  constructor(port: number) {
    this.#server = Bun.serve({ hostname: "127.0.0.1", port, fetch: (request) => this.#answer(request) });
  }

  get url() {
    return `http://127.0.0.1:${this.#server.port}`;
  }

  publish(channel: Release) {
    this.channel = channel;
    this.reports = [];
    this.pages = [];
    this.refused = 0;
    this.visits = 0;
  }

  async stop() {
    await this.#server.stop(true);
  }

  async #answer(request: Request) {
    const headers = { "access-control-allow-origin": "*" };
    const { pathname } = new URL(request.url);
    if (pathname === "/reports") {
      this.reports.push(...((await request.json()) as { events: ReportEvent[] }).events);
      return new Response(null, { status: 204 });
    }
    if (pathname === "/pages") {
      this.pages.push((await request.json()) as PageState);
      return Response.json({ channel: this.channel }, { headers });
    }
    if (pathname === "/first-request") {
      this.refused += 1;
      return new Response("down", { status: 503, headers });
    }
    if (pathname === "/visit") {
      this.visits += 1;
      return Response.json({ isFirst: this.visits === 1 }, { headers });
    }
    if (pathname === "/slow-request") {
      await Bun.sleep(6000);
      return new Response("late", { headers });
    }
    const file = Bun.file(path.join(distDir, "default", pathname));
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
  }
}

class TrialSource {
  static readonly #keyFile = path.join(keptDir, "update.key");
  readonly #publicKey: string;

  constructor(readonly feedUrl: string) {
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(TrialSource.#keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    this.#publicKey = createPublicKey(privateKey)
      .export({ type: "spki", format: "der" })
      .subarray(-32)
      .toString("base64");
  }

  static remove() {
    TestFolders.removeNow(appDir);
  }

  async write() {
    TrialSource.remove();
    await this.#put("package.json", JSON.stringify({ type: "module", name: `@${appName}`, version: "0.0.1" }));
    await this.#put(
      "tsconfig.json",
      JSON.stringify({
        extends: "../../tsconfig.json",
        compilerOptions: { allowJs: true, noEmit: true, resolveJsonModule: true, jsx: "preserve" },
        include: ["./**/*.ts", "./**/*.tsx"],
      }),
    );
    await this.#put("main.ts", `import { AkanApp } from "akanjs/server/akanApp";\n\nvoid new AkanApp().start();\n`);
    await this.#put(
      "lib/option.ts",
      `import { AkanOption } from "akanjs/server";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions;

export const option = new AkanOption<ModulesOptions>();
`,
    );
    await this.#put("env/env.client.type.ts", "export type AppClientEnv = Record<never, never>;\n");
    for (const side of ["client", "server"])
      await this.#put(
        `env/env.${side}.ts`,
        `import { env as main } from "./env.${side}.main";\n\nexport const env = main;\n`,
      );
    await this.#put("page/styles.css", `@import "tailwindcss";\n@import "akanjs/ui/styles.css";\n`);
    await this.#put("ui/TrialProbe.tsx", this.#probe());
  }

  async build(
    version: string,
    page: string,
    args: string[],
    { pages = {}, readyTimeout = 10_000 }: { pages?: Record<string, string>; readyTimeout?: number } = {},
  ) {
    const updates = {
      url: `${this.feedUrl}/updates`,
      publicKeys: [this.#publicKey],
      automatic: false,
      readyTimeout,
      report: { url: `${this.feedUrl}/reports` },
    };
    const native = { appName, appId, version, buildNum: 1, csp: false, updates };
    await this.#put(
      "akan.config.ts",
      `import type { AppConfig } from "akanjs";

const config: AppConfig = { native: ${JSON.stringify(native)} };

export default config;
`,
    );
    await this.#put("page/_index.tsx", page);
    for (const [name, text] of Object.entries(pages)) await this.#put(`page/${name}`, text);
    const build = Bun.spawn(["bun", "run", "akan", ...args], {
      cwd: workspaceRoot,
      env: {
        AKAN_PUBLIC_REPO_NAME: "akanjs",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        ...process.env,
        AKAN_NATIVE_UPDATE_KEY: TrialSource.#keyFile,
      },
      stdout: "inherit",
      stderr: "inherit",
    });
    expect(await build.exited).toBe(0);
  }

  pageOf(version: string, { setup = "", request = "" } = {}) {
    return `import { page } from "akanjs/client";
import { TrialProbe } from "../ui/TrialProbe";
${setup}
export default page().render(async () => {${request}
  return <TrialProbe version="${version}" />;
});
`;
  }

  guardedPage() {
    return `import { page, router } from "akanjs/client";

export default page()
  .guard(async () => {
    await fetch("${this.feedUrl}/first-request");
    router.redirect("/signin");
  })
  .render(() => <p>members</p>);
`;
  }

  closedPage() {
    return `import { page } from "akanjs/client";
import { app } from "akanjs/client/native";

export default page().render(async () => {
  const visit = (await (await fetch("${this.feedUrl}/visit")).json()) as { isFirst: boolean };
  if (visit.isFirst) {
    setTimeout(() => void app.exit(), 1500);
    await fetch("${this.feedUrl}/slow-request");
  }
  return <p>members</p>;
});
`;
  }

  async #put(name: string, text: string) {
    await Bun.write(path.join(appDir, name), text);
  }

  #probe() {
    return `"use client";
import { updates } from "akanjs/client/native";
import { useEffect } from "react";

const tell = async (state: object) => {
  const response = await fetch("${this.feedUrl}/pages", { method: "POST", body: JSON.stringify(state) });
  return (await response.json()) as { channel: string };
};

export const TrialProbe = ({ version }: { version: string }) => {
  useEffect(() => {
    void (async () => {
      const { channel } = await tell({ version, ...(await updates.getState()) });
      if (version !== "${firstVersion}") return;
      await updates.setChannel({ channel });
      const { available } = await updates.check();
      await tell({ version, ...(await updates.getState()), available });
      if (!available) return;
      await updates.download();
      await updates.apply();
    })();
  }, []);
  return <p>{version}</p>;
};
`;
  }
}

class TrialApp {
  static readonly #bundle = platform === "darwin" ? `${appName}.app` : appName;
  static readonly #os = { darwin: "macos", win32: "windows", linux: "linux" }[platform];
  static readonly #first = path.join(keptDir, "first", TrialApp.#bundle);
  static readonly #installed = path.join(keptDir, "installed", TrialApp.#bundle);
  static readonly #resources = platform === "darwin" ? "Contents/Resources" : "resources";
  static readonly #executable = {
    darwin: `Contents/MacOS/${appName}`,
    win32: `${appName}.exe`,
    linux: appName,
  }[platform];
  static readonly #data = {
    darwin: path.join(homedir(), "Library/Application Support", appId),
    win32: path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData/Local"), appId),
    linux: path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local/share"), appId),
  }[platform];

  static keepFirst() {
    cpSync(path.join(distDir, "default/build", TrialApp.#os, TrialApp.#bundle), TrialApp.#first, { recursive: true });
  }

  static feedPort() {
    const { url } = TrialApp.#read<{ url: string }>(TrialApp.#first, "updates.json");
    return Number(new URL(url).port);
  }

  //? A download's sync(1) on Linux waits for every dirty page on the machine: drained here, the builds' are not in it.
  static async installFirst() {
    TestFolders.removeNow(TrialApp.#data);
    rmSync(path.dirname(TrialApp.#installed), { recursive: true, force: true });
    cpSync(TrialApp.#first, TrialApp.#installed, { recursive: true });
    if (platform === "linux") await Bun.spawn(["sync"]).exited;
  }

  static installedVersion() {
    return TrialApp.#read<{ app: { version: string } }>(TrialApp.#installed, "boot.json").app.version;
  }

  static keepsPrevious() {
    return existsSync(`${TrialApp.#installed}.previous`);
  }

  static start() {
    Bun.spawn([path.join(TrialApp.#installed, TrialApp.#executable)], {
      env: { ...process.env, AKAN_NATIVE_ACTIVATION: "prohibited" },
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
    });
  }

  //? A release relaunches the app, so what runs at the end is not the process that was spawned.
  static async stop() {
    if (platform === "win32") await Bun.$`taskkill /F /IM ${TrialApp.#executable}`.quiet().nothrow();
    else await Bun.$`pkill -9 -f ${path.dirname(TrialApp.#installed)}`.quiet().nothrow();
  }

  static #read<Content>(app: string, name: string) {
    return JSON.parse(readFileSync(path.join(app, TrialApp.#resources, name), "utf8")) as Content;
  }
}

describe.skipIf(!enabled)("a desktop release on trial (build-desktop, publish-update)", () => {
  let feed: UpdateFeed;

  beforeAll(async () => {
    await TrialApp.stop();
    if (reuses) {
      feed = new UpdateFeed(TrialApp.feedPort());
      return;
    }
    TestFolders.removeNow(distDir);
    mkdirSync(keptDir, { recursive: true });
    feed = new UpdateFeed(0);
    const source = new TrialSource(feed.url);
    await source.write();
    await source.build(firstVersion, source.pageOf(firstVersion), ["build-desktop", appName, "--target", "default"]);
    TrialApp.keepFirst();
    const pages = {
      broken: source.pageOf(versions.broken, { setup: `\nJSON.parse("the module throws here");\n` }),
      hanging: source.pageOf(versions.hanging, { setup: "\nawait new Promise(() => undefined);\n" }),
      healthy: source.pageOf(versions.healthy),
      outage: source.pageOf(versions.outage, {
        request: `
  const response = await fetch("${feed.url}/first-request");
  if (!response.ok) throw new Error("the first request failed");`,
      }),
      guarded: source.guardedPage(),
      slow: source.pageOf(versions.slow, { request: `\n  await fetch("${feed.url}/slow-request");` }),
      closed: source.closedPage(),
    } satisfies Record<Release, string>;
    for (const release of ["broken", "hanging", "healthy", "outage", "closed"] as const)
      await source.build(versions[release], pages[release], ["publish-update", appName, "--channel", release]);
    await source.build(versions.guarded, pages.guarded, ["publish-update", appName, "--channel", "guarded"], {
      pages: { "signin.tsx": pages.broken },
    });
    rmSync(path.join(appDir, "page/signin.tsx"));
    await source.build(versions.slow, pages.slow, ["publish-update", appName, "--channel", "slow"], {
      readyTimeout: 3000,
    });
  }, 900_000);

  afterAll(async () => {
    TrialSource.remove();
    await TrialApp.stop();
    await feed.stop();
  });

  const settled = () => feed.reports.find(({ event }) => event === "confirmed" || event === "rolledBack");

  const tryRelease = async (release: Release) => {
    await TrialApp.stop();
    await TrialApp.installFirst();
    feed.publish(release);
    TrialApp.start();
    await until(() => !!settled(), `the end of the ${release} release's trial`);
    expect(feed.reports.map(({ event }) => event).slice(0, 2)).toEqual(["downloaded", "applied"]);
    expect(feed.pages[0]).toMatchObject({ version: firstVersion, bundle: null, rolledBack: null });
    return settled();
  };

  const seesFirstVersionAgain = async (verdict: ReportEvent | undefined) => {
    expect(verdict).toMatchObject({ event: "rolledBack", reason: "timeout" });
    await until(() => feed.pages.at(-1)?.available === false, "the first version's look for updates");
    expect(feed.pages.at(-1)).toMatchObject({
      version: firstVersion,
      bundle: null,
      trial: false,
      rolledBack: verdict?.bundle,
    });
    expect(feed.pages.every(({ version }) => version === firstVersion)).toBe(true);
    expect(TrialApp.installedVersion()).toBe(firstVersion);
  };

  test("whose page module throws on import is rolled back, and the first version runs again", async () => {
    await seesFirstVersionAgain(await tryRelease("broken"));
  }, 300_000);

  test("whose page module never finishes loading is rolled back the same way", async () => {
    await seesFirstVersionAgain(await tryRelease("hanging"));
  }, 300_000);

  test("whose first page sends the visitor to one that throws on import is rolled back the same way", async () => {
    await seesFirstVersionAgain(await tryRelease("guarded"));
    expect(feed.refused).toBeGreaterThan(0);
  }, 300_000);

  test("whose first page works is confirmed", async () => {
    expect(await tryRelease("healthy")).toMatchObject({ event: "confirmed" });
    await until(() => feed.pages.some(({ version }) => version === versions.healthy), "the new version's page");
    await until(() => !TrialApp.keepsPrevious(), "the removal of the first version");
    expect(TrialApp.installedVersion()).toBe(versions.healthy);
  }, 300_000);

  test("whose first request fails is confirmed all the same", async () => {
    expect(await tryRelease("outage")).toMatchObject({ event: "confirmed" });
    await until(() => feed.refused > 0, "the first page's request");
    await until(() => !TrialApp.keepsPrevious(), "the removal of the first version");
    expect(TrialApp.installedVersion()).toBe(versions.outage);
    expect(feed.pages.every(({ version }) => version === firstVersion)).toBe(true);
  }, 300_000);

  test("whose first request outlasts a readyTimeout under four seconds is confirmed", async () => {
    expect(await tryRelease("slow")).toMatchObject({ event: "confirmed" });
  }, 300_000);

  test("that its user closes while its first request is under way is confirmed at the latest the next time", async () => {
    await TrialApp.stop();
    await TrialApp.installFirst();
    feed.publish("closed");
    TrialApp.start();
    await until(() => feed.visits === 1, "the first visit");
    await Bun.sleep(4000);
    if (!settled()) TrialApp.start();
    await until(() => !!settled(), "the end of the closed release's trial");
    expect(settled()).toMatchObject({ event: "confirmed" });
  }, 300_000);
});
