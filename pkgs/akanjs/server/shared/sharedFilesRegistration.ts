import type { WebAppManifest } from "../../client/csrTypes";
import { sharedFilesPath } from "../../common/sharedFilesPath";

const DEFAULT_MAX_FILES = 10;

interface FilesTarget {
  action: string;
  params: { files: { accept: string[] }[] };
  maxFiles?: number;
}

/** How a page starts the service worker that takes the files shared to it (`web/sharedFilesWorker.ts`). */
export class SharedFilesRegistration {
  //? A hash of the worker's script, written out: worked out here, it would put that script into the renderer's bundle.
  static readonly version = "2hyi46ja7g99e";

  /**
   * The script a page registers the worker with, null without a share target for files. Only an installed app is
   * offered in a share sheet, so a tab gets no worker, and other sites nothing to post to.
   */
  static scriptOf({ shareTarget }: WebAppManifest): string | null {
    if (!SharedFilesRegistration.#isFilesTarget(shareTarget)) return null;
    const { action, params, maxFiles = DEFAULT_MAX_FILES } = shareTarget;
    const scope = action.split("?")[0] ?? action;
    const rules = new URLSearchParams([
      ...params.files.flatMap(({ accept }) => accept.map((type) => ["type", type])),
      ["max", String(maxFiles)],
      ["v", SharedFilesRegistration.version],
    ]);
    const [script, options] = [`${scope}.js?${rules}`, { scope }].map((value) =>
      JSON.stringify(value).replaceAll("<", "\\u003c"),
    );
    return `addEventListener("load",()=>{const take=()=>navigator.serviceWorker?.register(${script},${options}).catch(()=>{});matchMedia("(display-mode: browser)").matches?addEventListener("appinstalled",take):take()})`;
  }

  static #isFilesTarget(target: unknown): target is FilesTarget {
    const { action, params } = (target ?? {}) as Partial<FilesTarget>;
    return typeof action === "string" && (action.split("?")[0] ?? "").endsWith(sharedFilesPath) && !!params?.files;
  }
}
