import { preferences } from "@akanjs/native/plugins/preferences";
import { secureStorage } from "@akanjs/native/plugins/secure-storage";
import { ServerOrigin } from "../base/serverOrigin";
import { nativePlatform } from "../client/nativeShell";
import { installMarkerKey, storedAuthTokenKeyOf } from "../client/storageKeys";
import { BootReads } from "../fetch/client/bootReads";

//* The first script of a built CSR page: it sends the reads the last start recorded while the bundle is still being
//* read and run, so the page's own requests find their answers on the way (`BootReads`).
//? Its imports are the files it names and the two native plugins, never an akanjs barrel: one would bring the bundle
//? this script exists to run ahead of.
const appName = process.env.AKAN_PUBLIC_APP_NAME ?? "";

const homeServer = (): string | null => {
  const launched = (globalThis as { __AKAN_NATIVE__?: { env?: Record<string, string | undefined> } }).__AKAN_NATIVE__
    ?.env?.PUBLIC_AKAN_SERVER_URL;
  //? Left as written where the build defines no such key, and this script runs before anything gives the page a `process`.
  const built = typeof process === "undefined" ? undefined : process.env.AKAN_PUBLIC_SERVER_URL;
  const server = launched ?? built;
  return server ? new URL(server).origin : null;
};

//? As `getEnv` reads it: the server a past launch switched to and kept, while this page still allows it.
const kept = ServerOrigin.stored(appName);
const switched = kept && kept !== homeServer() ? kept : null;

//? As `secretStorage` reads it: iOS keeps the Keychain past an uninstall, so a token under no marker of this install
//? is another install's, and `storage.ts` clears it before its first use.
const storedToken = async (): Promise<string | null> => {
  const key = ServerOrigin.keyOf(storedAuthTokenKeyOf(appName), switched);
  if (!nativePlatform()) return globalThis.localStorage.getItem(key);
  const [marker, token] = await Promise.all([preferences.get({ key: installMarkerKey }), secureStorage.get({ key })]);
  return marker.value ? token.value : null;
};

//? Security: the token goes to the page's own origin and the server this launch calls, whatever URL the record holds.
const origins = () => {
  const server = switched ?? homeServer();
  return [globalThis.location.origin, ...(server ? [server] : [])];
};

BootReads.install();
const record = BootReads.stored(BootReads.storageKeyOf(appName));
if (record)
  void storedToken()
    .then((jwt) => BootReads.replay(record, { jwt, origins: origins() }))
    .catch(() => undefined);
