import { BuiltApp } from "./builtApp/BuiltApp";

/**
 * Starts what `akan build` wrote, as its image does, and asks it for pages as a browser would: each has to be a
 * document, and every script and stylesheet it names has to be there.
 *
 *   bun infra/test/runBuiltApp.ts dist/apps/minimal / /en/explore   start the build, ask, stop it
 *   bun infra/test/runBuiltApp.ts http://127.0.0.1:8282 /           ask a server that runs already
 */
class BuiltPages {
  static readonly #assetTypes = { js: /javascript/, css: /^text\/css/ };

  static async run([target, ...pages]: string[]) {
    if (!target) throw new Error("Name the build's folder (dist/apps/<app>), or the address of a server that runs it.");
    const asked = pages.length ? pages : ["/"];
    if (/^https?:/.test(target)) {
      BuiltPages.#say(`ready after ${(await BuiltApp.untilReady(target)).toFixed(1)} s`);
      return await BuiltPages.#ask(target, asked);
    }
    const from = performance.now();
    const app = await BuiltApp.start(target);
    try {
      BuiltPages.#say(`ready after ${((performance.now() - from) / 1000).toFixed(1)} s`);
      await BuiltPages.#ask(app.origin, asked);
      await app.stop();
      BuiltPages.#say("stopped when told to, with exit code 0");
    } finally {
      await app.end();
    }
  }

  static #say(text: string) {
    console.info(`[built-app] ${text}`);
  }

  static async #ask(origin: string, pages: string[]) {
    for (const page of pages) await BuiltPages.#openPage(new URL(page, origin));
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
    await Promise.all(assets.map(async (asset) => await BuiltPages.#openAsset(asset)));
    BuiltPages.#say(`${url.pathname} -> ${res.url}: ${res.status}, ${html.length} characters, ${assets.length} assets`);
  }

  static async #openAsset(asset: string) {
    const res = await fetch(asset);
    const { size } = await res.blob();
    const kind = new URL(asset).pathname.endsWith(".css") ? "css" : "js";
    if (!res.ok || !size || !BuiltPages.#assetTypes[kind].test(res.headers.get("content-type") ?? ""))
      throw new Error(`${asset} answered ${res.status} ${res.headers.get("content-type")} with ${size} bytes`);
  }
}

try {
  await BuiltPages.run(process.argv.slice(2));
} catch (error) {
  console.error(`[built-app] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
