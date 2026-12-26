import type { FetchPolicy } from "akanjs/common";
import type { SerializedEndpoint } from "akanjs/signal";
import type { FetchBridge, FetchBridgeCall } from "./fetchClientTypes";
import type { ErrorConstructor, RestoredError } from "./remoteError";

const FETCH_BRIDGE_KEY = Symbol.for("akanjs.fetch.bridge");
const globalWithFetchBridge = globalThis as typeof globalThis & { [FETCH_BRIDGE_KEY]?: FetchBridge | null };

export interface BridgedCall extends Pick<FetchBridgeCall, "key" | "type" | "signal"> {
  endpoint: SerializedEndpoint;
  option?: FetchPolicy;
  argMap: Map<string, unknown>;
}

/** The host of an MCP App view, which carries every call of the tab while it is set. */
export class ViewBridge {
  static get current(): FetchBridge | null {
    return globalWithFetchBridge[FETCH_BRIDGE_KEY] ?? null;
  }
  static set(bridge: FetchBridge | null) {
    globalWithFetchBridge[FETCH_BRIDGE_KEY] = bridge;
  }

  // A refusal the server described arrives as a payload, and becomes the app's own `Err` the way an HTTP one does.
  static async call(
    bridge: FetchBridge,
    { endpoint, option, argMap, ...call }: BridgedCall,
    { timeout, ErrorCls }: { timeout?: number | false; ErrorCls?: ErrorConstructor },
  ) {
    try {
      return await bridge.call({
        ...call,
        args: Object.fromEntries(argMap),
        returns: endpoint.returns,
        timeout: option?.timeout ?? endpoint.timeout ?? timeout,
      });
    } catch (error) {
      const payload = (error as RestoredError | null)?.toJSON?.();
      throw payload && ErrorCls ? ErrorCls.fromJSON(payload) : error;
    }
  }
}
