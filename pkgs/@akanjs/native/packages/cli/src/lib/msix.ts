// What the config says for an .msix (platforms/windows-msix.ts), checked before anything is built.

import { windowsVersion } from "../platforms/windows-version.ts";
import type { ResolvedConfig } from "./project.ts";

export interface MsixIdentity {
  /** Package/Identity Name in Partner Center. */
  identity: string;
  /** Package/Identity Publisher: the subject of the certificate that signs, e.g. "CN=Acme Ltd, C=KR". */
  publisher: string;
}

export function checkMsix(msix: Partial<MsixIdentity> | undefined, problems: string[]): void {
  if (msix === undefined) return;
  const { identity, publisher } = msix ?? {};
  if (typeof identity !== "string" || !/^[A-Za-z0-9.-]{3,50}$/.test(identity))
    problems.push(
      `desktop.msix.identity must be 3 to 50 letters, digits, "." or "-", as Partner Center names the app (got ${JSON.stringify(identity)})`,
    );
  if (typeof publisher !== "string" || !/^[A-Za-z0-9.]+=[^\r\n]+$/.test(publisher))
    problems.push(
      `desktop.msix.publisher must be a certificate's subject like "CN=Acme Ltd" (got ${JSON.stringify(publisher)})`,
    );
}

/** The fourth number is the Microsoft Store's own, so the build number is not in it. */
export const msixVersion = (version: string): string => windowsVersion(version, 0);

/** Why an .msix cannot be built of this app. */
export function msixProblems({ app, desktop, icon }: Pick<ResolvedConfig, "app" | "desktop" | "icon">): string[] {
  const version = msixVersion(app.version);
  return [
    ...(desktop.msix ? [] : ["desktop.msix is not set: { identity, publisher }, as Partner Center names them"]),
    ...(icon ? [] : ["an .msix needs the app's icon"]),
    ...(version.split(".").some((part) => Number(part) > 65_535)
      ? [`app.version ${app.version} has a number over 65535, the highest one Windows takes for a package`]
      : []),
  ];
}
