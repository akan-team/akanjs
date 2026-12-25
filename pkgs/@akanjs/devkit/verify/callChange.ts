import type { ArgFact, CallShapeFact } from "@akanjs/language";
import type { EndpointAddress } from "./endpointAddress";
import type { RenamedClasses } from "./renamedClasses";

export interface CalledEndpoint {
  name: string;
  verb: string | null;
  call: CallShapeFact;
  address: EndpointAddress;
  file: string;
  line: number;
}

const isPositional = ({ kind }: ArgFact) => kind === "param" || kind === "room" || kind === "msg";
const isSameArg = (arg: ArgFact) => (other: ArgFact) => other.name === arg.name && other.kind === arg.kind;

/** What a build made before a change meets where an endpoint of it answers another way. */
export class CallChange {
  readonly #was: CalledEndpoint;
  readonly #now: CalledEndpoint;
  readonly #renamed: RenamedClasses;

  constructor(was: CalledEndpoint, now: CalledEndpoint, renamed: RenamedClasses) {
    this.#was = was;
    this.#now = now;
    this.#renamed = renamed;
  }

  /** `problem` is read after "which", and null where the call is answered as before. */
  read(): { problem: string | null; isMoved: boolean } {
    const [was, now] = [this.#was.call, this.#now.call];
    const reshaped =
      this.#verbProblem() ?? this.#positionProblem(was.args.filter(isPositional), now.args.filter(isPositional));
    const moved = reshaped ? null : this.#addressProblem();
    const problem =
      reshaped ?? moved ?? this.#namedProblem(was.args, now.args) ?? this.#answerProblem(was.returns, now.returns);
    return { problem, isMoved: moved !== null };
  }

  #verbProblem(): string | null {
    const [was, now] = [this.#was.verb, this.#now.verb];
    return was && now && was !== now ? `was a ${was} and is a ${now}` : null;
  }

  #addressProblem(): string | null {
    if (this.#was.address.isSameAs(this.#now.address)) return null;
    const [was, now] = [this.#was.address.text, this.#now.address.text];
    return was && now && was !== now ? `was at ${was} and is at ${now}` : "has another address";
  }

  //? The wire holds these by their place, so another name for one is no change, and one more or less is.
  #positionProblem(was: ArgFact[], now: ArgFact[]): string | null {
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
      if (!this.#isReadAs(arg.type, next.type)) return `takes "${next.name}" as ${next.type} and took ${arg.type}`;
    }
    return null;
  }

  #namedProblem(was: ArgFact[], now: ArgFact[]): string | null {
    const old = was.filter((arg) => !isPositional(arg));
    const next = now.filter((arg) => !isPositional(arg));
    const isLost = (arg: ArgFact) => !next.some(isSameArg(arg));
    const isAdded = (arg: ArgFact) => !old.some(isSameArg(arg));
    const required = next.find((arg) => isAdded(arg) && !arg.optional);
    if (required) return `newly requires "${required.name}"`;
    for (const arg of next) {
      const before = old.find(isSameArg(arg));
      if (!before) continue;
      if (before.optional && !arg.optional) return `now requires "${arg.name}"`;
      if (!this.#isReadAs(before.type, arg.type)) return `takes "${arg.name}" as ${arg.type} and took ${before.type}`;
    }
    //? One the server stopped reading is ignored. Another name in its very place looks like a rename, which loses the
    //? value an older build sends.
    for (const [idx, arg] of old.entries()) {
      const inPlace = next[idx];
      if (inPlace && isLost(arg) && isAdded(inPlace) && inPlace.type === arg.type)
        return `reads "${inPlace.name}" where it read "${arg.name}"`;
    }
    return null;
  }

  #answerProblem(was: string | null, now: string | null) {
    const isWider = (type: string) => now === type.replace("Light", "");
    if (!was || !now || now === "Any" || isWider(was) || this.#isReadAs(now, was) || this.#renamed.has(was, now))
      return null;
    return `answers ${now} and answered ${was}`;
  }

  /** Whether what was sent as one type is read as the other; a type the code does not name is taken to be. */
  #isReadAs(sent: string | null, read: string | null): boolean {
    if (!sent || !read || read === "Any") return true;
    const wireOf = (type: string) => type.replace(/\bID\b/, "String");
    return wireOf(sent) === wireOf(read) || (sent === "Int" && read === "Float") || this.#renamed.has(sent, read);
  }
}
