import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "guards.ts",
    content: `import type { Guard, GuardScope, SignalContext } from "akanjs/signal";

import { CurrentUserId } from "./internalArgs";

export class SignedIn implements Guard {
  static name = "SignedIn";
  // "account" — the verdict reads the caller and nothing about the call, so an MCP catalogue can evaluate it with
  // no arguments and hide what this caller certainly cannot use. Required: "resource" is never evaluated for a
  // listing, so a guard like this one marked that way would filter nothing.
  static scope: GuardScope = "account";

  canPass(context: SignalContext): boolean {
    // A guest still has an account — libs/shared resolves one to \`{ appName, environment }\` — so only an
    // identity on it proves a sign-in.
    return !!new CurrentUserId().getArg(context);
  }
}

// Open locally and under \`akan test\` so the sample works before sign-in; once the app signs users in, use SignedIn.
export class LocalOrSignedIn implements Guard {
  static name = "LocalOrSignedIn";
  static scope: GuardScope = "account";

  canPass(context: SignalContext): boolean {
    const environment = process.env.AKAN_PUBLIC_ENV;
    return environment === "local" || environment === "testing" || new SignedIn().canPass(context);
  }
}
`,
  };
}
