import { getEnv, getMountPath } from "akanjs/base";
import { StoredFileUrl } from "akanjs/common";

/** What stands before a path of this app's server, from the page: empty where the page is on that server. */
export const serverBase = (): string => {
  const env = getEnv();
  if (env.side !== "client" || env.renderMode !== "csr") return "";
  const mount = getMountPath();
  if (mount) return mount;
  const { protocol, host } = new URL(env.serverHttpUri);
  return protocol === window.location.protocol && host === window.location.host ? "" : `${protocol}//${host}`;
};

//? A stored file URL is relative to the server that wrote it (`/api/localFile/getBlob/…`). A CSR page served from
//? another origin, such as a native shell's app://localhost, would resolve it against itself instead.
export const resolveServerUrl = (url: string): string => {
  const address = StoredFileUrl.pathOf(url) ?? url;
  if (!address.startsWith("/") || address.startsWith("//")) return address;
  const env = getEnv();
  if (env.side !== "client" || env.renderMode !== "csr") return address;
  //? Under a host's path every file of the app, bundled or stored, is served below the mount.
  const isServed = !!getMountPath() || address === env.apiPrefix || address.startsWith(`${env.apiPrefix}/`);
  return isServed ? `${serverBase()}${address}` : address;
};
