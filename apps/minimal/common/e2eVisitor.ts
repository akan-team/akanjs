interface VisitorHost {
  __e2eSignedIn?: boolean;
  __e2eLatency?: number;
  __e2eReads?: string[];
}
const host = globalThis as VisitorHost;

/** The visitor of the devOnly `/e2e` pages under a layout that asks for a sign-in; a test sets it on `globalThis`. */
export const e2eVisitor = {
  isSignedIn: () => !!host.__e2eSignedIn,
  arrive: async () => await new Promise<void>((resolve) => setTimeout(resolve, host.__e2eLatency ?? 100)),
  read: async (name: string): Promise<{ id: string }> => {
    (host.__e2eReads ??= []).push(name);
    await e2eVisitor.arrive();
    return (host.__e2eSignedIn ? { id: "member" } : undefined) as { id: string };
  },
};
