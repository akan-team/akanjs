import { sharedFilesField, sharedFilesPath } from "../../common/sharedFilesPath";
import { shareTargetParams } from "../../common/shareTargetParams";

const MAX_WAITING = 100;
const MAX_BYTES = 500 * 1024 * 1024;
const MAX_TEXT = 1_000_000;
/** The one item that says what came when `MAX_WAITING` were there; the next such share takes its place. */
const FULL = "full";
/** As long as the page lists an item (`KEPT_MS` of the native plugin `incoming`). */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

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
  //* A browser writes a file as the transaction ends, long after put() answered.
  const write = async (item) => {
    const opened = await store("readwrite");
    opened.put(item);
    await new Promise((resolve, reject) => {
      opened.transaction.oncomplete = resolve;
      opened.transaction.onabort = () => reject(opened.transaction.error);
    });
    const pages = new BroadcastChannel("akan-incoming");
    pages.postMessage(null);
    pages.close();
  };
  const keep = async (form) => {
    const kept = await answered((await store("readonly")).getAll());
    const waiting = kept.filter(({ id, at }) => id !== "${FULL}" && at > Date.now() - ${KEPT_MS});
    const isFull = waiting.length >= ${MAX_WAITING};
    const id = isFull ? "${FULL}" : crypto.randomUUID();
    const item = { id, kind: "share", at: Date.now(), files: [], skipped: [] };
    for (const [key, field] of Object.entries(${JSON.stringify(shareTargetParams)})) {
      const value = form.get(field);
      if (typeof value !== "string" || !value.trim()) continue;
      if (isFull || value.length > ${MAX_TEXT}) item.skipped.push({ name: key, reason: "size" });
      else item[key] = value;
    }
    let room = isFull ? 0 : ${MAX_BYTES};
    for (const { files } of waiting) for (const { blob } of files) room -= blob.size;
    for (const file of form.getAll("${sharedFilesField}")) {
      if (typeof file === "string" || (!file.name && !file.size)) continue;
      const taken = takes(file.type.split(";")[0].trim().toLowerCase());
      //* Chromium hands a file it had no room to read over as an empty one: on a computer, one of some 500 MB.
      const fits = file.size > 0 && file.size <= room;
      const reason = item.files.length >= maxFiles ? "count" : !taken ? "type" : fits ? null : "size";
      if (reason) item.skipped.push({ name: nameOf(file), reason });
      else {
        item.files.push({ name: nameOf(file), blob: file });
        room -= file.size;
      }
    }
    if (!item.title && !item.text && !item.url && !item.files.length && !item.skipped.length) return;
    try {
      await write(item);
    } catch {
      const left = item.files.map(({ name }) => ({ name, reason: "size" }));
      await write({ ...item, files: [], skipped: [...item.skipped, ...left] });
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
}
