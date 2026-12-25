import { getApiPrefix } from "akanjs/base";

//? Development stored a file under the server's own address, `http://localhost:8282/api/localFile/getBlob/…`.
const localServer = /^http:\/\/localhost(?::\d+)?(?=\/)/;

/** The address a file kept on the server's own disk is stored under. */
export class StoredFileUrl {
  static get prefix() {
    return `${getApiPrefix()}/localFile/getBlob`;
  }

  /** The file's path on this app, wherever it was stored; `null` for an address of anything else. */
  static pathOf(url: string): string | null {
    const path = url.replace(localServer, "");
    return path.startsWith(`${StoredFileUrl.prefix}/`) ? path : null;
  }
}
