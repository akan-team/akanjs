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
  isMoved: boolean;
  file: string;
  /** 0 once the file is gone too. */
  line: number;
}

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

  /** `owners` hold the code of one app, its own folder first and then the libs it uses. */
  static changesBetween(
    before: CalledEndpoints,
    after: CalledEndpoints,
    owners: string[],
    renamed = RenamedClasses.none,
  ): CalledEndpointChange[] {
    const answered = after.#answeredBy(owners);
    const byName = new Map(answered.map((endpoint) => [endpoint.name, endpoint]));
    const byAddress = new Map(answered.map((endpoint) => [endpoint.address.key, endpoint]));
    byAddress.delete(null);
    const called = new Map(before.#answeredBy(owners).map((endpoint) => [endpoint.name, endpoint]));
    return [...called.values()].flatMap((was): CalledEndpointChange[] => {
      const { name, file, line } = was;
      const now = byAddress.get(was.address.key) ?? byName.get(name);
      if (now) {
        const change = new CallChange(was, now, renamed).read();
        return change.problem ? [{ name, ...change, file: now.file, line: now.line }] : [];
      }
      //? Marked in an earlier change, so whoever removes it has let the older builds go.
      if (was.call.deprecated || after.#isPartial(file)) return [];
      return [{ name, problem: null, isMoved: false, file, line: after.#texts.has(file) ? line : 0 }];
    });
  }

  //? An app's own come last: `fetch.<name>` is the app's where a lib has the name too.
  #answeredBy(owners: string[]): CalledEndpoint[] {
    return [...owners].reverse().flatMap((owner) =>
      [...this.#files].flatMap(([file, { endpoints, slices }]) => {
        if (ownerOf(file) !== owner) return [];
        const module = modulePathOf(file);
        const prefixOf = (model: string | null) => (module?.kind === "service" ? "" : (model ?? module?.name ?? ""));
        return [
          ...endpoints.flatMap(({ model, keys }) =>
            keys.map(({ name, verb, call, span }): CalledEndpoint => {
              const address = new EndpointAddress(name, verb, call, prefixOf(model));
              return { name, verb, call, address, file, line: span.line + 1 };
            }),
          ),
          ...slices.flatMap(({ model, keys }) =>
            (model ? keys : []).map(({ name: suffix, call: written, span }): CalledEndpoint => {
              const name = sliceNames(model ?? "", suffix).endpoint.list;
              const call = { ...written, route: { options: {}, partial: false } };
              const address = new EndpointAddress(name, "query", call, prefixOf(model));
              return { name, verb: "query", call, address, file, line: span.line + 1 };
            }),
          ),
        ];
      }),
    );
  }

  #isPartial(file: string) {
    const { endpoints = [], slices = [] } = this.#files.get(file) ?? {};
    return [...endpoints, ...slices].some(({ partial }) => partial);
  }
}
