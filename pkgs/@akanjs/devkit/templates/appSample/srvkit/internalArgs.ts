import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "internalArgs.ts",
    content: `import type { InternalArg, SignalContext } from "akanjs/signal";

export class CurrentUserId implements InternalArg<string | null> {
  getArg(context: SignalContext): string | null {
    // \`context.get\` reads what the account middleware resolved, on every transport. Branching on
    // \`getHttpContext()\` would return null for the same caller arriving over a websocket or MCP.
    // An app's own middleware may put the id on the account itself; libs/shared puts it on \`self\` or \`me\`.
    const account = context.get<{ id?: string; self?: { id?: string }; me?: { id?: string } }>("account");
    return account?.id ?? account?.self?.id ?? account?.me?.id ?? null;
  }
}
`,
  };
}
