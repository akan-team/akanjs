import { StackProbe } from "@apps/minimal/ui";
import { page, router } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .guard(() => {
    const host = globalThis as { __e2eSignedOut?: boolean; __e2eGuardRuns?: number };
    host.__e2eGuardRuns = (host.__e2eGuardRuns ?? 0) + 1;
    if (host.__e2eSignedOut) router.redirect("/e2e/stack/tab-b");
  })
  .render(() => <StackProbe name="guarded" itemId="guarded" />);
