import { aclCheck } from "./acl.ts";
import { AkanNativeError } from "./errors.ts";
import type { Implementation, WebPlugin } from "./plugin.ts";
import { runtime } from "./runtime.ts";

export type PluginRoute = ReturnType<typeof createPluginRoute>;

export function createPluginRoute<Api, Events>(id: string, web?: WebPlugin<Api, Events>) {
  const nativeDecl = () => {
    const decl = runtime().boot.plugins[id];
    return decl && decl !== "web" ? decl : null;
  };
  const webAllowed = () => {
    const boot = runtime().boot;
    const decl = boot.plugins[id];
    return boot.platform === "web" || decl === "web" || (typeof decl === "object" && decl.web === true);
  };

  const implementation = (method: string): Implementation => {
    if (runtime().boot.platform !== "web" && nativeDecl()?.methods.includes(method)) return "native";
    if (webAllowed() && typeof (web?.methods as Record<string, unknown> | undefined)?.[method] === "function")
      return "web";
    return "none";
  };

  const eventImplementation = (event: string): Implementation => {
    if (runtime().boot.platform !== "web" && nativeDecl()?.events.includes(event)) return "native";
    if (webAllowed() && typeof (web?.events as Record<string, unknown> | undefined)?.[event] === "function")
      return "web";
    return "none";
  };

  const access = (item: string) => {
    const boot = runtime().boot;
    return aclCheck(boot.acl, id, item, boot.windowId ?? 1);
  };
  const notAllowed = (what: string) =>
    new AkanNativeError("NOT_ALLOWED", `${id}.${what} is not allowed by the app's capabilities`);

  return { implementation, eventImplementation, access, notAllowed };
}
