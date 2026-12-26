import { layout, router } from "akanjs/client";

interface LinkedHost {
  __e2eHeld?: Promise<void>;
  __e2eAsks?: number;
  __e2eSignedOut?: boolean;
}

export default layout()
  .guard(async () => {
    const host = globalThis as LinkedHost;
    host.__e2eAsks = (host.__e2eAsks ?? 0) + 1;
    await host.__e2eHeld;
    if (host.__e2eSignedOut) router.redirect("/e2e/stack/tab-b");
  })
  .render(({ children }) => <>{children}</>);
