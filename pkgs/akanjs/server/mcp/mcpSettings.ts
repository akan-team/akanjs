import type { AkanServer } from "../akanServer";
import { McpServerEnv, type McpServerOption } from "./mcpServerOption";

type McpSettingsOfServer = Pick<AkanServer, "mcp" | "mcpReadOnly" | "mcpAuth" | "mcpOption">;

export class McpSettings {
  static merged(current: McpSettingsOfServer, mcp: boolean | McpServerOption): Partial<McpSettingsOfServer> {
    // An object without `enabled` only configures the surface, and the env switch can only narrow.
    const requested = typeof mcp === "boolean" ? mcp : (mcp.enabled ?? current.mcp);
    const on = requested && McpServerEnv.enabled();
    if (typeof mcp === "boolean") return { mcp: on };
    const { enabled: _enabled, readOnly, auth, excludeSignals, excludeEndpoints, shelves, ...rest } = mcp;
    const { mcpOption } = current;
    return {
      mcp: on,
      mcpReadOnly: readOnly ?? current.mcpReadOnly,
      mcpAuth: auth ? { ...current.mcpAuth, ...McpSettings.#defined(auth) } : current.mcpAuth,
      mcpOption: McpSettings.#defined({
        ...mcpOption,
        ...McpSettings.#defined(rest),
        excludeSignals: McpSettings.#added(mcpOption.excludeSignals, excludeSignals),
        excludeEndpoints: McpSettings.#added(mcpOption.excludeEndpoints, excludeEndpoints),
        shelves: shelves ? { ...mcpOption.shelves, ...shelves } : mcpOption.shelves,
      }),
    };
  }

  static #added(current: string[] | undefined, names: string[] | undefined) {
    return names ? [...new Set([...(current ?? []), ...names])] : current;
  }

  // Code wins over the env only for a value: a spread would let `{ path: undefined }` erase what the env supplied.
  static #defined<T extends object>(source: T): Partial<T> {
    return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined)) as Partial<T>;
  }
}
