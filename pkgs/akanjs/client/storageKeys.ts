import { legacyAuthTokenKey } from "../common/authCookie";

//? Free of `akanjs/base`: the first script of a CSR page (`webkit/bootReadsEntry`) reads the token before the bundle runs.
export const installMarkerKey = "akan:installed";

//? Storage is no cookie jar, so it keeps the app-scoped name: `__Host-` means nothing there.
export const storedAuthTokenKeyOf = (appName: string) => `${legacyAuthTokenKey}:${appName}`;

/** Left by a sign-out for the store, which clears that person's form drafts where it next opens a form. */
export const signedOutKeyOf = (appName: string) => `akan.signed-out.${appName}`;

/**
 * The cookie that counts how often somebody signed out on a page of this browser. The server repeats it in each document
 * it draws for somebody, which tells one from before a sign-out from one drawn since; it says nothing of who that was.
 */
export const signOutsKeyOf = (appName: string) => `akan.sign-outs.${appName}`;

/** The IndexedDB database in which `@akanjs/native/plugins/documents` keeps a browser's file handles. */
export const documentsDatabase = "akan-documents";
