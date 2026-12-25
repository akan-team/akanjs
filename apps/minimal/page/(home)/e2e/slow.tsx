import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none" })
  .guard(async () => {
    const host = globalThis as { __e2eGuardRuns?: number };
    host.__e2eGuardRuns = (host.__e2eGuardRuns ?? 0) + 1;
    await new Promise((resolve) => setTimeout(resolve, 500));
  })
  .head(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return <title>Slow</title>;
  })
  .render(() => <StackProbe name="slow" itemId="slow" />);
