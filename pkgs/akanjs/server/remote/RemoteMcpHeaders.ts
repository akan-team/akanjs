import { isRecord } from "akanjs/common";

interface PropertyPath {
  key: string;
  above: PropertyPath | null;
  depth: number;
}

/** An argument the server wants repeated in the `Mcp-Param-<name>` header, and where it sits in the arguments. */
export interface RemoteMcpParam {
  name: string;
  path: string[];
}

/** What the `2026-07-28` revision has a client repeat from the body of a request into its headers. */
export class RemoteMcpHeaders {
  //? A listing is the remote's to choose, and each mark is one more header of every call.
  static readonly maxMarks = 32;
  static readonly maxDepth = 16;
  static readonly #mark = "x-mcp-header";
  static readonly #plain = /^[\x21-\x7E](?:[\x20-\x7E\t]*[\x21-\x7E])?$/;
  static readonly #token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  static readonly #markable = new Set(["string", "integer", "boolean"]);
  /** Keywords holding schemas by name, whose keys are therefore no keywords. */
  static readonly #named = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);
  /** Keywords holding a value, which may have any key. */
  static readonly #values = new Set(["default", "const", "enum", "examples"]);

  static ofRequest(method: string, params: Record<string, unknown>): Record<string, string> {
    const named = params.name ?? params.uri;
    return {
      "mcp-method": method,
      ...(typeof named === "string" ? { "mcp-name": RemoteMcpHeaders.encode(named) } : {}),
    };
  }

  static ofArguments(params: readonly RemoteMcpParam[], args: Record<string, unknown>): Record<string, string> {
    const headers: Record<string, string> = {};
    for (const { name, path } of params) {
      const value = path.reduce<unknown>(
        (at, key) => (isRecord(at) && Object.hasOwn(at, key) ? at[key] : undefined),
        args,
      );
      if (typeof value === "string" || typeof value === "boolean" || Number.isSafeInteger(value))
        headers[`mcp-param-${name.toLowerCase()}`] = RemoteMcpHeaders.encode(String(value));
    }
    return headers;
  }

  static encode(value: string): string {
    const sentinel = value.startsWith("=?base64?") && value.endsWith("?=");
    if (RemoteMcpHeaders.#plain.test(value) && !sentinel) return value;
    return `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
  }

  /** The marked arguments of a tool, or `null` for a tool whose marks the revision has a client leave out. */
  static paramsOf(inputSchema: unknown): RemoteMcpParam[] | null {
    const params: RemoteMcpParam[] = [];
    const names = new Set<string>();
    //? A work list, not recursion: the schema is another party's, and one nested deep enough would end the stack.
    const pending: { schema: unknown; path: PropertyPath | null; reachable: boolean }[] = [
      { schema: inputSchema, path: null, reachable: true },
    ];
    for (let next = pending.pop(); next; next = pending.pop()) {
      const { schema, path, reachable } = next;
      if (Array.isArray(schema)) {
        for (const item of schema) pending.push({ schema: item, path: null, reachable: false });
        continue;
      }
      if (!isRecord(schema)) continue;
      if (Object.hasOwn(schema, RemoteMcpHeaders.#mark)) {
        const name = schema[RemoteMcpHeaders.#mark];
        if (typeof name !== "string" || !RemoteMcpHeaders.#token.test(name) || names.has(name.toLowerCase()))
          return null;
        if (!reachable || !path || !RemoteMcpHeaders.#isMarkable(schema.type)) return null;
        if (params.length >= RemoteMcpHeaders.maxMarks || path.depth > RemoteMcpHeaders.maxDepth) return null;
        names.add(name.toLowerCase());
        params.push({ name, path: RemoteMcpHeaders.#keysOf(path) });
      }
      for (const [keyword, value] of Object.entries(schema)) {
        if (RemoteMcpHeaders.#values.has(keyword)) continue;
        if (!RemoteMcpHeaders.#named.has(keyword) || !isRecord(value)) {
          pending.push({ schema: value, path: null, reachable: false });
          continue;
        }
        const inside = reachable && keyword === "properties";
        const depth = (path?.depth ?? 0) + 1;
        for (const [key, property] of Object.entries(value))
          pending.push({ schema: property, path: inside ? { key, above: path, depth } : null, reachable: inside });
      }
    }
    return params;
  }

  static #isMarkable(type: unknown): boolean {
    const types = (Array.isArray(type) ? type : [type]).filter((name) => name !== "null");
    return types.length > 0 && types.every((name) => RemoteMcpHeaders.#markable.has(String(name)));
  }

  static #keysOf(path: PropertyPath): string[] {
    const keys: string[] = [];
    for (let at: PropertyPath | null = path; at; at = at.above) keys.push(at.key);
    return keys.reverse();
  }
}
