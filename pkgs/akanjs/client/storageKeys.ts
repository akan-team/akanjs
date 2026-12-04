import { legacyAuthTokenKey } from "../common/authCookie";

//? Free of `akanjs/base`: the first script of a CSR page (`webkit/bootReadsEntry`) reads the token before the bundle runs.
export const installMarkerKey = "akan:installed";

//? Storage is no cookie jar, so it keeps the app-scoped name: `__Host-` means nothing there.
export const storedAuthTokenKeyOf = (appName: string) => `${legacyAuthTokenKey}:${appName}`;
