import type { CallShapeFact } from "@akanjs/language";
import { trimSlashes } from "akanjs/common";

interface AddressParts {
  method: string | null;
  /** `globalPrefix: false` takes the endpoint out of the app's own prefix. */
  isOutside: boolean | null;
  prefix: string | null;
  path: string | null;
}

const socketVerbs = new Set(["pubsub", "message"]);
//? An older build fills the values in where they stand, so a parameter's name is no part of the address.
const isSamePart = (one: string | boolean, other: string | boolean) =>
  `${one}`.replace(/:\w+/g, ":") === `${other}`.replace(/:\w+/g, ":");

/** Where the server answers a call, as `EndpointInfo.getRoutePath` mounts it. A part the code does not show is null. */
export class EndpointAddress {
  readonly #parts: AddressParts;

  /** `model` is the name a model's module puts before its endpoints; empty for a service's. */
  constructor(name: string, verb: string | null, { route, args }: CallShapeFact, model: string) {
    //? The server mounts a pubsub or a message by its bare name, whatever module or options it has.
    const isSocket = !!verb && socketVerbs.has(verb);
    const { options, partial } = isSocket ? { options: {}, partial: false } : route;
    const optionOr = (option: string | false | undefined, fallback: string) =>
      option === undefined ? (partial ? null : fallback) : option || "";
    const params = args.flatMap((arg) => (arg.kind === "param" ? `:${arg.name}` : []));
    const path = options.path || (partial ? null : [options.name || name, ...params].join("/"));
    const prefix = isSocket ? "" : optionOr(options.prefix, model);
    this.#parts = {
      method: verb === "mutation" ? optionOr(options.method, "POST") : verb && (isSocket ? verb : "GET"),
      isOutside: options.globalPrefix === false || (partial ? null : false),
      prefix: prefix === null ? null : trimSlashes(prefix.trim()),
      path: path && trimSlashes(path),
    };
  }

  /** Whether it left the app's own prefix; null where the code does not show it. */
  get isOutside(): boolean | null {
    return this.#parts.isOutside;
  }

  /** `POST /invoice/hold/:id`; null where the code does not show all of it. */
  get text(): string | null {
    const { method, prefix, path } = this.#parts;
    return method === null || prefix === null || path === null
      ? null
      : `${method} /${[prefix, path].filter((part) => part).join("/")}`;
  }

  /** Whether two that are shown whole are one address, and otherwise whether any part both show differs. */
  isSameAs(other: EndpointAddress): boolean {
    const [was, now] = [this.#parts, other.#parts];
    const isSame = (one: string | boolean | null, other: string | boolean | null) =>
      one === null || other === null || isSamePart(one, other);
    if (!isSame(was.isOutside, now.isOutside)) return false;
    if (this.text !== null && other.text !== null) return isSamePart(this.text, other.text);
    return isSame(was.method, now.method) && isSame(was.prefix, now.prefix) && isSame(was.path, now.path);
  }

  /** The same for every endpoint that would take this call; null where the code does not show all of it. */
  get key(): string | null {
    const { text, isOutside } = this;
    return text === null || isOutside === null ? null : `${isOutside} ${text.replace(/:\w+/g, ":")}`;
  }
}
