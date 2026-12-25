import {
  type ArgFact,
  type CallShapeFact,
  createAst,
  createFactReader,
  type FileFacts,
  type RouteFact,
} from "@akanjs/language";
import { sliceNames } from "akanjs/common/akanNames.ts";
import { moduleRoleOf, ownerOf } from "akanjs/common/moduleConvention.ts";
import { parseSource, ts } from "../util/typescript";

/** An endpoint a build made before a change calls, and the server no longer answers as that build asks. */
export interface CalledEndpointChange {
  /** What a page calls it by: `fetch.<name>`. */
  name: string;
  /** What happened to it, read after "which"; null for one that is gone. */
  problem: string | null;
  file: string;
  /** 0 once the file is gone too. */
  line: number;
}

interface CalledEndpoint {
  name: string;
  verb: string | null;
  call: CallShapeFact;
  file: string;
  line: number;
}

const factReader = createFactReader(ts, createAst(ts));
const isPositional = ({ kind }: ArgFact) => kind === "param" || kind === "room" || kind === "msg";
const isSameArg = (arg: ArgFact) => (other: ArgFact) => other.name === arg.name && other.kind === arg.kind;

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
  static changesBetween(before: CalledEndpoints, after: CalledEndpoints, owners: string[]): CalledEndpointChange[] {
    const answered = after.#answeredBy(owners);
    return [...before.#answeredBy(owners).values()].flatMap((was): CalledEndpointChange[] => {
      const { name, file, line } = was;
      const now = answered.get(name);
      if (now) {
        const problem = CalledEndpoints.#problemOf(was, now);
        return problem ? [{ name, problem, file: now.file, line: now.line }] : [];
      }
      //? Marked in an earlier change, so whoever removes it has let the older builds go.
      if (was.call.deprecated || after.#isPartial(file)) return [];
      return [{ name, problem: null, file, line: after.#texts.has(file) ? line : 0 }];
    });
  }

  //? The address is the endpoint's own name, whichever module declares it. An app's own is read last: it wins over a lib's.
  #answeredBy(owners: string[]): Map<string, CalledEndpoint> {
    const answered = new Map<string, CalledEndpoint>();
    for (const owner of [...owners].reverse())
      for (const [file, { endpoints, slices }] of this.#files) {
        if (ownerOf(file) !== owner) continue;
        for (const { name, verb, call, span } of endpoints.flatMap(({ keys }) => keys))
          answered.set(name, { name, verb, call, file, line: span.line + 1 });
        for (const { model, keys } of slices)
          for (const { name: suffix, call, span } of model ? keys : []) {
            const name = sliceNames(model ?? "", suffix).endpoint.list;
            answered.set(name, { name, verb: "query", call, file, line: span.line + 1 });
          }
      }
    return answered;
  }

  #isPartial(file: string) {
    const { endpoints = [], slices = [] } = this.#files.get(file) ?? {};
    return [...endpoints, ...slices].some(({ partial }) => partial);
  }

  static #problemOf(was: CalledEndpoint, now: CalledEndpoint): string | null {
    if (was.verb && now.verb && was.verb !== now.verb) return `was a ${was.verb} and is a ${now.verb}`;
    if (CalledEndpoints.#isMoved(was.call.route, now.call.route)) return "has another address";
    return (
      CalledEndpoints.#positionProblem(was.call.args.filter(isPositional), now.call.args.filter(isPositional)) ??
      CalledEndpoints.#namedProblem(was.call.args, now.call.args) ??
      CalledEndpoints.#answerProblem(was.call.returns, now.call.returns)
    );
  }

  static #isMoved(was: RouteFact, now: RouteFact): boolean {
    const isRead = !was.partial && !now.partial;
    return Object.keys({ ...was.options, ...now.options }).some((name) => {
      const [before, after] = [was.options[name], now.options[name]];
      return before !== after && (isRead || (before !== undefined && after !== undefined));
    });
  }

  //? The wire holds these by their place, so another name for one is no change, and one more or less is.
  static #positionProblem(was: ArgFact[], now: ArgFact[]): string | null {
    const added = now.slice(was.length).find(({ optional }) => !optional);
    if (added) return `newly requires "${added.name}"`;
    if (was.length > now.length) {
      const lost = was.find((arg) => !now.some(isSameArg(arg))) ?? was[now.length];
      return `no longer takes "${lost?.name}"`;
    }
    for (const [idx, arg] of was.entries()) {
      const next = now[idx];
      if (!next) continue;
      if (next.name !== arg.name && was.some(isSameArg(next)))
        return `takes "${next.name}" in the place of "${arg.name}"`;
      if (!CalledEndpoints.#isReadAs(arg.type, next.type))
        return `takes "${next.name}" as ${next.type} and took ${arg.type}`;
    }
    return null;
  }

  static #namedProblem(was: ArgFact[], now: ArgFact[]): string | null {
    const old = was.filter((arg) => !isPositional(arg));
    const next = now.filter((arg) => !isPositional(arg));
    const lost = old.filter((arg) => !next.some(isSameArg(arg)));
    const added = next.filter((arg) => !old.some(isSameArg(arg)));
    const required = added.find(({ optional }) => !optional);
    if (required) return `newly requires "${required.name}"`;
    for (const arg of next) {
      const before = old.find(isSameArg(arg));
      if (!before) continue;
      if (before.optional && !arg.optional) return `now requires "${arg.name}"`;
      if (!CalledEndpoints.#isReadAs(before.type, arg.type))
        return `takes "${arg.name}" as ${arg.type} and took ${before.type}`;
    }
    //? One the server stopped reading is ignored; one that has another name now loses the value an older build sends.
    const renamed = lost.find(({ type }) => added.some((arg) => arg.type === type));
    return renamed ? `no longer reads "${renamed.name}"` : null;
  }

  static #answerProblem(was: string | null, now: string | null) {
    const isWider = (type: string) => now === type.replace("Light", "");
    if (!was || !now || now === "Any" || isWider(was) || CalledEndpoints.#isReadAs(now, was)) return null;
    return `answers ${now} and answered ${was}`;
  }

  /** Whether what was sent as one type is read as the other; a type the code does not name is taken to be. */
  static #isReadAs(sent: string | null, read: string | null): boolean {
    if (!sent || !read || read === "Any") return true;
    const wireOf = (type: string) => type.replace(/\bID\b/, "String");
    return wireOf(sent) === wireOf(read) || (sent === "Int" && read === "Float");
  }
}
