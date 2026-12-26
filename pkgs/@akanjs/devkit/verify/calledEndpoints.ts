import { createAst, createFactReader, type FileFacts } from "@akanjs/language";
import { sliceNames } from "akanjs/common/akanNames.ts";
import { modulePathOf, moduleRoleOf, ownerOf } from "akanjs/common/moduleConvention.ts";
import { parseSource, ts } from "../util/typescript";
import { CallChange, type CalledEndpoint } from "./callChange";
import { EndpointAddress } from "./endpointAddress";
import { RenamedClasses } from "./renamedClasses";

/** An endpoint a build made before a change calls, and the server no longer answers as that build asks. */
export interface CalledEndpointChange {
  /** What a page calls it by: `fetch.<name>`. */
  name: string;
  /** What happened to it, read after "which"; null for one that is gone. */
  problem: string | null;
  /** `covered`: a library still declares it, and the app's module of that name took the library's place. */
  kind: "gone" | "covered" | "moved" | "reshaped";
  file: string;
  /** 0 once the file is gone too. */
  line: number;
}

type Family = "endpoints" | "slices";

interface MountedEndpoint extends CalledEndpoint {
  family: Family;
  /** Its folder under `lib/`, by which the server takes an app's module for a library's. */
  module: string;
}

const families = ["endpoints", "slices"] as const;
const factReader = createFactReader(ts, createAst(ts));

/** The endpoints one side of a change answers, read from its signal files alone. */
export class CalledEndpoints {
  readonly #texts: ReadonlyMap<string, string>;
  readonly #files = new Map<string, FileFacts>();

  /** `twin` is the other side: what it read of a file with the same text is taken over. */
  constructor(texts: ReadonlyMap<string, string>, twin?: CalledEndpoints) {
    this.#texts = texts;
    for (const [file, text] of texts) {
      if (moduleRoleOf(file) !== "signal") continue;
      const read = twin && twin.#texts.get(file) === text ? twin.#files.get(file) : undefined;
      this.#files.set(file, read ?? factReader.read(parseSource(file, text), ownerOf(file)));
    }
  }

  /** `owners` hold the code of one app: its own folder first, then the libs, each after those it uses. */
  static changesBetween(
    before: CalledEndpoints,
    after: CalledEndpoints,
    owners: string[],
    renamed = RenamedClasses.none,
  ): CalledEndpointChange[] {
    const answered = after.#mountedFor(owners);
    const byName = new Map(answered.map((endpoint) => [endpoint.name, endpoint]));
    const byAddress = new Map(answered.map((endpoint) => [endpoint.address.key, endpoint]));
    byAddress.delete(null);
    return before.#mountedFor(owners).flatMap((was): CalledEndpointChange[] => {
      const now = byAddress.get(was.address.key) ?? byName.get(was.name);
      if (!now) return after.#lossOf(was, owners);
      const { problem, kind } = new CallChange(was, now, renamed).read();
      return problem ? [{ name: was.name, problem, kind, file: now.file, line: now.line }] : [];
    });
  }

  #lossOf({ name, call, family, module, file, line }: MountedEndpoint, owners: string[]): CalledEndpointChange[] {
    const reach = this.#reachOf(this.#modulesOf(owners).get(module) ?? [], family);
    const cover = reach.at(-1);
    const isCovered =
      !reach.includes(file) && this.#declaredIn(file, family).some((declared) => declared.name === name);
    //? Marked in an earlier change, so whoever removes it has let the older builds go.
    if (call.deprecated || [file, ...reach].some((read) => this.#isPartial(read))) return [];
    if (!cover || !isCovered)
      return [{ name, problem: null, kind: "gone", file, line: this.#texts.has(file) ? line : 0 }];
    const problem = `the ${modulePathOf(file)?.name} module of ${ownerOf(cover)} does not take over from ${ownerOf(file)}`;
    const covering = this.#files.get(cover)?.[family][0]?.span.line ?? 0;
    return [{ name, problem, kind: "covered", file: cover, line: covering + 1 }];
  }

  /** The files of each module, the one the server mounts first. */
  #modulesOf([app, ...libs]: string[]): Map<string, string[]> {
    const modules = new Map<string, string[]>();
    for (const owner of [app, ...libs.toReversed()])
      for (const file of this.#files.keys())
        if (ownerOf(file) === owner) {
          const module = modulePathOf(file)?.folder ?? file;
          modules.set(module, [...(modules.get(module) ?? []), file]);
        }
    return modules;
  }

  //? The server keeps one module of a name. A library's own stays reachable only as long as each one above spreads it.
  #reachOf(files: string[], family: Family): string[] {
    const end = files.findIndex((file) => {
      const classes = this.#files.get(file)?.[family] ?? [];
      return classes.length > 0 && !classes.some(({ extendsLibs }) => extendsLibs);
    });
    return end < 0 ? files : files.slice(0, end + 1);
  }

  #mountedFor(owners: string[]): MountedEndpoint[] {
    return [...this.#modulesOf(owners)].flatMap(([module, files]) =>
      families.flatMap((family) => {
        const taken = new Set<string>();
        return this.#reachOf(files, family).flatMap((file) => {
          const own = this.#declaredIn(file, family).filter(({ name }) => !taken.has(name));
          for (const { name } of own) taken.add(name);
          return own.map((endpoint) => ({ ...endpoint, family, module }));
        });
      }),
    );
  }

  #declaredIn(file: string, family: Family): CalledEndpoint[] {
    const { endpoints = [], slices = [] } = this.#files.get(file) ?? {};
    const module = modulePathOf(file);
    const prefixOf = (model: string | null) => (module?.kind === "service" ? "" : (model ?? module?.name ?? ""));
    if (family === "endpoints")
      return endpoints.flatMap(({ model, keys }) =>
        keys.map(({ name, verb, call, span }) => {
          const address = new EndpointAddress(name, verb, call, prefixOf(model));
          return { name, verb, call, address, isLive: false, file, line: span.line + 1 };
        }),
      );
    return slices.flatMap(({ model, keys }) =>
      (model ? keys : []).map(({ name: suffix, live, call: written, span }) => {
        const name = sliceNames(model ?? "", suffix).endpoint.list;
        const call = { ...written, route: { options: {}, partial: false } };
        const address = new EndpointAddress(name, "query", call, prefixOf(model));
        return { name, verb: "query", call, address, isLive: live, file, line: span.line + 1 };
      }),
    );
  }

  #isPartial(file: string) {
    const { endpoints = [], slices = [] } = this.#files.get(file) ?? {};
    return [...endpoints, ...slices].some(({ partial }) => partial);
  }
}
