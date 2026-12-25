import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Starts what `akan build` wrote, as its image does, and asks it for pages as a browser would: each has to be a
 * document, and every script and stylesheet it names has to be there.
 *
 *   bun infra/test/runBuiltApp.ts dist/apps/minimal / /en/explore   start the build, ask, stop it
 *   bun infra/test/runBuiltApp.ts http://127.0.0.1:8282 /           ask a server that runs already
 */
class BuiltApp {
  static readonly #bootMs = 90_000;
  //? A server gives what it holds 30 s to end once it is told to stop.
  static readonly #stopMs = 40_000;
  static readonly #assetTypes = { js: /javascript/, css: /^text\/css/ };

  static async run([target, ...pages]: string[]) {
    if (!target) throw new Error("Name the build's folder (dist/apps/<app>), or the address of a server that runs it.");
    const asked = pages.length ? pages : ["/"];
    if (/^https?:/.test(target)) return await BuiltApp.#ask(target, asked);
    const dir = path.resolve(target);
    if (!existsSync(path.join(dir, "main.js"))) throw new Error(`${dir} holds no main.js: build the app first.`);
    const data = await mkdtemp(path.join(tmpdir(), "akan-built-app-"));
    const port = BuiltApp.#freePort();
    const server = Bun.spawn([process.execPath, "main.js"], {
      cwd: dir,
      //? The build's own env alone, as in the image: this repository's .env is not among what it was built with.
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        PORT: String(port),
        AKAN_SQLITE_DIR: data,
        JWT_SECRET: crypto.randomUUID() + crypto.randomUUID(),
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    try {
      await BuiltApp.#ask(`http://127.0.0.1:${port}`, asked, () => server.exitCode);
      server.kill("SIGTERM");
      const code = await Promise.race([server.exited, Bun.sleep(BuiltApp.#stopMs).then(() => null)]);
      if (code !== 0)
        throw new Error(code === null ? "the server did not stop when told to" : `it stopped with ${code}`);
      BuiltApp.#say("stopped when told to, with exit code 0");
    } finally {
      server.kill("SIGKILL");
      await server.exited;
      await rm(data, { recursive: true, force: true });
    }
  }

  static #say(text: string) {
    console.info(`[built-app] ${text}`);
  }

  static #freePort() {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = probe;
    probe.stop(true);
    return port;
  }

  static async #ask(origin: string, pages: string[], exitCode: () => number | null = () => null) {
    const from = performance.now();
    while (!(await BuiltApp.#isReady(origin))) {
      if (exitCode() !== null) throw new Error(`the server ended with ${exitCode()} before it was ready`);
      if (performance.now() - from > BuiltApp.#bootMs)
        throw new Error(`the server was not ready within ${BuiltApp.#bootMs / 1000} s`);
      await Bun.sleep(200);
    }
    BuiltApp.#say(`ready after ${((performance.now() - from) / 1000).toFixed(1)} s`);
    for (const page of pages) await BuiltApp.#openPage(new URL(page, origin));
  }

  static async #isReady(origin: string) {
    return await fetch(new URL("/_akan/app/ready", origin)).then(
      ({ ok }) => ok,
      () => false,
    );
  }

  static async #openPage(url: URL) {
    const res = await fetch(url, { headers: { Accept: "text/html" } });
    const html = await res.text();
    if (!res.ok || !/^text\/html/.test(res.headers.get("content-type") ?? "") || !/<body[\s>]/.test(html))
      throw new Error(`${url} answered ${res.status} with ${html.length} characters, which is no page`);
    const assets = [
      ...new Set(
        [...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(
          ([, asset = ""]) => new URL(asset.replaceAll("&amp;", "&"), new URL("/", res.url)).href,
        ),
      ),
    ];
    if (!assets.length) throw new Error(`${res.url} names no script and no stylesheet`);
    await Promise.all(assets.map(async (asset) => await BuiltApp.#openAsset(asset)));
    BuiltApp.#say(`${url.pathname} -> ${res.url}: ${res.status}, ${html.length} characters, ${assets.length} assets`);
  }

  static async #openAsset(asset: string) {
    const res = await fetch(asset);
    const { size } = await res.blob();
    const kind = new URL(asset).pathname.endsWith(".css") ? "css" : "js";
    if (!res.ok || !size || !BuiltApp.#assetTypes[kind].test(res.headers.get("content-type") ?? ""))
      throw new Error(`${asset} answered ${res.status} ${res.headers.get("content-type")} with ${size} bytes`);
  }
}

try {
  await BuiltApp.run(process.argv.slice(2));
} catch (error) {
  console.error(`[built-app] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
