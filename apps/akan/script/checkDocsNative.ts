import path from "node:path";
import { nativeIdleCalls, nativeLimits, nativeOwnCalls } from "../common/nativeLimit";
import { type NativeSupport, nativeSupport } from "../common/nativeSupport";
import { NativeManifests } from "./nativeManifests";
import { NativePages } from "./nativePages";

const internalFile = path.join(import.meta.dir, "docsNativeInternal.json");
const webkitRoot = path.resolve(import.meta.dir, "../../../pkgs/akanjs/webkit");

type Support = Record<string, NativeSupport>;

export interface NativeCheck {
  support: Support;
  pages: Pick<NativePages, "slides" | "tables" | "texts">;
  /** `<id>` for a whole plugin or `<id>.<name>` for one call or event, with the reason no page shows it. */
  internal: Record<string, string>;
  helpersOf: (id: string) => string[];
}

export class CheckDocsNative {
  static #membersOf({ methods, events }: NativeSupport) {
    return [...new Set([...Object.keys(methods), ...Object.keys(events)])];
  }

  static staleSupport(committed: Support, manifests: Support): string[] {
    return [...new Set([...Object.keys(committed), ...Object.keys(manifests)])]
      .filter((id) => !Bun.deepEquals(committed[id], manifests[id]))
      .sort()
      .map((id) => `${id}  apps/akan/common/nativeSupport.ts is behind its manifest; run bun run native:support`);
  }

  static findings({ support, pages, internal, helpersOf }: NativeCheck): string[] {
    const findings: string[] = [];
    const used = new Set<string>();
    const isInternal = (name: string) => {
      if (!(name in internal)) return false;
      used.add(name);
      return true;
    };
    for (const [id, plugin] of Object.entries(support)) {
      if (!plugin.name) findings.push(`${id}  src/index.ts of the plugin exports no object with this id`);
      if (isInternal(id)) continue;
      const slides = pages.slides.filter((slide) => slide.id === id);
      if (!slides.length) {
        findings.push(`${id}  is on no docs page; add a NativeFeature under references/akanjs/native`);
        continue;
      }
      if (!pages.tables.some(({ href, ids }) => ids.includes(id) && slides.some((slide) => slide.href === href)))
        findings.push(`${id}  is missing from the NativeTable that links to ${slides[0]?.href}`);
      const keys = slides.flatMap(({ calls }) => calls);
      const names = new Set(keys.map((key) => key.split("(")[0] ?? key));
      for (const name of CheckDocsNative.#membersOf(plugin)) {
        const isWritten = names.has(name) || pages.texts.some((text) => CheckDocsNative.#isCalled(text, plugin, name));
        if (!isWritten && !isInternal(`${id}.${name}`))
          findings.push(`${id}.${name}  is on no docs page and not in docsNativeInternal.json`);
      }
      const known = new Set([...Object.keys(plugin.methods), ...helpersOf(id)]);
      for (const key of keys) {
        const name = key.split("(")[0] ?? key;
        if (key.includes("(") ? !known.has(name) : !(name in plugin.events))
          findings.push(
            `${id}  names ${key}, which is no ${key.includes("(") ? "call, hook or helper" : "event"} of it`,
          );
      }
    }
    for (const { ids, href } of pages.tables)
      for (const id of ids.filter((entry) => !(entry in support)))
        findings.push(`${id}  is in the NativeTable for ${href}, and no plugin has this id`);
    for (const name of Object.keys(internal).filter((entry) => !used.has(entry)))
      findings.push(`${name}  in docsNativeInternal.json, but a docs page names it or no plugin has it`);
    return findings;
  }

  static staleLimits(support: Support): string[] {
    const noted = [
      ...Object.keys(nativeLimits).map((id) => ({ id, names: [] as string[] })),
      ...Object.entries(nativeOwnCalls).map(([id, names]) => ({ id, names })),
      ...Object.entries(nativeIdleCalls).map(([id, calls]) => ({ id, names: Object.keys(calls) })),
    ];
    return noted.flatMap(({ id, names }) => {
      const plugin = support[id];
      if (!plugin) return [`${id}  in nativeLimit.ts, and no plugin has this id`];
      const members = CheckDocsNative.#membersOf(plugin);
      return names
        .filter((name) => !members.includes(name))
        .map((name) => `${id}.${name}  in nativeLimit.ts, and the plugin has no such call or event`);
    });
  }

  static #isCalled(text: string, { name: handle, events }: NativeSupport, name: string) {
    if (!text.includes(`${handle}.`)) return false;
    if (text.includes(`${handle}.${name}(`)) return true;
    return name in events && text.includes(`${handle}.listen("${name}"`);
  }

  static async #webkitHooks(): Promise<string[]> {
    const hooks: string[] = [];
    for await (const file of new Bun.Glob("**/use*.{ts,tsx}").scan({ cwd: webkitRoot })) {
      const text = await Bun.file(path.join(webkitRoot, file)).text();
      hooks.push(...[...text.matchAll(/^export (?:const|function) (use\w+)/gm)].map((match) => match[1] ?? ""));
    }
    return hooks;
  }

  static async run() {
    const [manifests, pages, internal, hooks] = await Promise.all([
      NativeManifests.read(),
      NativePages.read(),
      Bun.file(internalFile).json() as Promise<Record<string, string>>,
      CheckDocsNative.#webkitHooks(),
    ]);
    const ids = Object.keys(manifests);
    const helpers = new Map(
      await Promise.all(ids.map(async (id) => [id, await NativeManifests.exportsOf(id)] as [string, string[]])),
    );
    const findings = [
      ...CheckDocsNative.staleSupport(nativeSupport, manifests),
      ...CheckDocsNative.staleLimits(manifests),
      ...CheckDocsNative.findings({
        support: manifests,
        pages,
        internal,
        helpersOf: (id) => [...(helpers.get(id) ?? []), ...hooks],
      }),
    ];
    for (const finding of findings) console.info(finding);
    const calls = ids.flatMap((id) => CheckDocsNative.#membersOf(manifests[id] as NativeSupport)).length;
    console.info(
      `\n${ids.length} native plugins, ${calls} calls and events, ${Object.keys(internal).length} internal, ${findings.length} finding(s)`,
    );
    if (findings.length) process.exit(1);
  }
}

if (import.meta.main) await CheckDocsNative.run();
