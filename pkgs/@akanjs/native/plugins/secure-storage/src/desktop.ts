// Desktop: the page's store in packages/desktop/src/secretStore.ts, which says what it protects against. Guarded secrets
// are a Mac's alone so far (locked.ts).
import { join } from "node:path";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createSecretStore, type SecretStore } from "../../../packages/desktop/src/secretStore.ts";
import type { SecureStorageApi } from "./index.ts";
import { LockedSecrets } from "./locked.ts";

export { decrypt, encrypt, quoteForSecurity } from "../../../packages/desktop/src/secretStore.ts";

export interface DesktopSecureStorageOptions {
  /** Keychain service of the data key. Default `<app id>.akan-native.secure-storage`. */
  service?: (ctx: DesktopContext) => string;
  /** The encrypted values. Default `<appDataDir>/secure-storage.json`. */
  file?: (ctx: DesktopContext) => string;
  platform?: NodeJS.Platform;
}

function checkKey(key: unknown): string {
  if (typeof key !== "string" || key.length === 0)
    throw new AkanNativeError("INVALID_ARGS", "key must be a non-empty string");
  return key;
}

export function createDesktopSecureStorage(options: DesktopSecureStorageOptions = {}) {
  const stores = new Map<string, SecretStore>();
  const serviceOf = (ctx: DesktopContext) => options.service?.(ctx) ?? `${ctx.app.id}.akan-native.secure-storage`;
  const locked =
    (options.platform ?? process.platform) === "darwin" ? new LockedSecrets((ctx) => `${serviceOf(ctx)}.locked`) : null;
  const guarded = () => {
    if (!locked) throw new AkanNativeError("UNSUPPORTED", "no guarded secrets on this system");
    return locked;
  };
  const storeFor = (ctx: DesktopContext): SecretStore => {
    const service = serviceOf(ctx);
    const file = options.file?.(ctx) ?? join(ctx.appDataDir, "secure-storage.json");
    const id = `${service}\0${file}`;
    let store = stores.get(id);
    if (!store) {
      store = createSecretStore({ service, file, label: `${ctx.app.name} secure storage`, shell: ctx.shell });
      stores.set(id, store);
    }
    return store;
  };

  return defineDesktopPlugin<SecureStorageApi>({
    id: "secure-storage",
    methods: {
      async get(args, ctx) {
        const name = checkKey(args?.key);
        return { value: await storeFor(ctx).get(name) };
      },
      async set(args, ctx) {
        const name = checkKey(args?.key);
        if (typeof args.value !== "string") throw new AkanNativeError("INVALID_ARGS", "value must be a string");
        await storeFor(ctx).set(name, args.value);
      },
      async setLocked(args, ctx) {
        const name = checkKey(args?.key);
        if (typeof args.value !== "string") throw new AkanNativeError("INVALID_ARGS", "value must be a string");
        await guarded().set(ctx, name, args.value);
      },
      async getLocked(args, ctx) {
        const name = checkKey(args?.key);
        if (typeof args.reason !== "string" || args.reason === "")
          throw new AkanNativeError("INVALID_ARGS", "reason must be a non-empty string");
        return { value: await guarded().get(ctx, name, args.reason) };
      },
      async remove(args, ctx) {
        const name = checkKey(args?.key);
        storeFor(ctx).remove(name);
        await locked?.remove(ctx, name);
      },
      async keys(_args, ctx) {
        return { keys: await storeFor(ctx).keys() };
      },
      async clear(_args, ctx) {
        storeFor(ctx).clear();
        await locked?.remove(ctx);
      },
    },
  });
}

export default createDesktopSecureStorage();
