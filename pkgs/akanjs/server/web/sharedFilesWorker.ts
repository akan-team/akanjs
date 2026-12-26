import type { WebAppManifest } from "../../client/csrTypes";
import { sharedFilesField, sharedFilesPath } from "../../common/sharedFilesPath";
import { shareTargetParams } from "../../common/shareTargetParams";

const DEFAULT_MAX_FILES = 10;
const MAX_WAITING = 100;
const MAX_BYTES = 500 * 1024 * 1024;
const MAX_TEXT = 1_000_000;

interface FilesTarget {
  action: string;
  params: { files: { accept: string[] }[] };
  maxFiles?: number;
}

/**
 * Files shared to an installed web app arrive as a form post, which only a service worker can take without sending
 * them to the server. This one answers the one path under the app's page, so it stands beside any worker for `/`. It
 * keeps the share where `useIncoming()` finds it and goes on to the page.
 */
export class SharedFilesWorker {
  //? Security: any site can post such a form in a tab of its own, and nothing the worker sees tells it from a share. So
  //? it is bounded, takes the app's types only, and nothing it keeps leaves the browser before a person says so.
  static readonly script = `(() => {
  const asked = new URL(location.href).searchParams;
  const accepts = asked.getAll("type").map((type) => type.toLowerCase());
  const maxFiles = Number(asked.get("max"));
  const own = new URL(registration.scope).pathname;
  const takes = (type) =>
    accepts.some((accept) => accept === "*/*" || (accept.endsWith("/*") ? type.startsWith(accept.slice(0, -1)) : type === accept));
  const nameOf = (file) => {
    const name = file.name.split(/[\\\\/]/).pop().replace(/[\\u0000-\\u001f\\u007f]/g, "").trim().slice(0, 255);
    return name && name !== "." && name !== ".." ? name : "file";
  };
  const answered = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const store = async (mode) => {
    const request = indexedDB.open("akan-incoming", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("opened", { keyPath: "id" });
    return (await answered(request)).transaction("opened", mode).objectStore("opened");
  };
  const keep = async (form) => {
    const item = { id: crypto.randomUUID(), kind: "share", at: Date.now(), files: [], skipped: [] };
    for (const [key, field] of Object.entries(${JSON.stringify(shareTargetParams)})) {
      const value = form.get(field);
      if (typeof value !== "string" || !value.trim()) continue;
      if (value.length > ${MAX_TEXT}) item.skipped.push({ name: key, reason: "size" });
      else item[key] = value;
    }
    const waiting = await answered((await store("readonly")).getAll());
    if (waiting.length >= ${MAX_WAITING}) return;
    let room = ${MAX_BYTES};
    for (const { files } of waiting) for (const { blob } of files) room -= blob.size;
    for (const file of form.getAll("${sharedFilesField}")) {
      if (typeof file === "string" || (!file.name && !file.size)) continue;
      const taken = takes(file.type.split(";")[0].trim().toLowerCase());
      const reason = item.files.length >= maxFiles ? "count" : !taken ? "type" : file.size > room ? "size" : null;
      if (reason) item.skipped.push({ name: nameOf(file), reason });
      else {
        item.files.push({ name: nameOf(file), blob: file });
        room -= file.size;
      }
    }
    if (!item.title && !item.text && !item.url && !item.files.length && !item.skipped.length) return;
    try {
      await answered((await store("readwrite")).put(item));
    } catch {
      const left = item.files.map(({ name }) => ({ name, reason: "size" }));
      await answered((await store("readwrite")).put({ ...item, files: [], skipped: [...item.skipped, ...left] }));
    }
  };
  addEventListener("install", () => skipWaiting());
  addEventListener("fetch", (event) => {
    const { request } = event;
    const { origin, pathname, search } = new URL(request.url);
    if (request.method !== "POST" || request.destination !== "document" || pathname !== own) return;
    const page = origin + (own.slice(0, -${sharedFilesPath.length}) || "/") + search;
    const kept = request.formData().then(keep).catch((error) => console.warn("[akan] a share could not be kept", error));
    event.respondWith(kept.then(() => Response.redirect(page, 303)));
  });
})();
`;
  static readonly #version = Bun.hash(SharedFilesWorker.script).toString(36);
  static readonly #headers = {
    "Content-Type": "text/javascript; charset=utf-8",
    "Cache-Control": "no-cache",
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
  };

  static isShare(pathname: string): boolean {
    return pathname.endsWith(sharedFilesPath);
  }

  static answer(url: URL): Response | null {
    if (url.pathname.endsWith(`${sharedFilesPath}.js`))
      return new Response(SharedFilesWorker.script, { headers: SharedFilesWorker.#headers });
    if (!SharedFilesWorker.isShare(url.pathname)) return null;
    //* A share the browser had no worker for. Its body is not read; the page it opens registers the worker.
    //? Relative, so that it holds behind a proxy's prefix and can never name another host.
    const page = url.pathname.slice(0, -sharedFilesPath.length).split("/").at(-1);
    return new Response(null, {
      status: 303,
      headers: { Location: `${page ? `../../${page}` : "../"}${url.search}`, "Cache-Control": "no-store" },
    });
  }

  /**
   * The script a page registers the worker with, null without a share target for files. Only an installed app is
   * offered in a share sheet, so a tab gets no worker, and other sites nothing to post to.
   */
  static registration({ shareTarget }: WebAppManifest): string | null {
    if (!SharedFilesWorker.#isFilesTarget(shareTarget)) return null;
    const { action, params, maxFiles = DEFAULT_MAX_FILES } = shareTarget;
    const scope = action.split("?")[0] ?? action;
    const rules = new URLSearchParams([
      ...params.files.flatMap(({ accept }) => accept.map((type) => ["type", type])),
      ["max", String(maxFiles)],
      ["v", SharedFilesWorker.#version],
    ]);
    const [script, options] = [`${scope}.js?${rules}`, { scope }].map((value) =>
      JSON.stringify(value).replaceAll("<", "\\u003c"),
    );
    return `addEventListener("load",()=>{const take=()=>navigator.serviceWorker?.register(${script},${options}).catch(()=>{});matchMedia("(display-mode: browser)").matches?addEventListener("appinstalled",take):take()})`;
  }

  static #isFilesTarget(target: unknown): target is FilesTarget {
    const { action, params } = (target ?? {}) as Partial<FilesTarget>;
    return typeof action === "string" && SharedFilesWorker.isShare(action.split("?")[0] ?? "") && !!params?.files;
  }
}
