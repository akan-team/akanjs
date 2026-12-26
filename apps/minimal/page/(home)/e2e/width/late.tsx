import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: { base: "stack", lg: "none" }, previousPageStays: "untilDrawn" })
  .loading(() => <p data-e2e="width-loading">loading</p>)
  .render(async () => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    return <StackProbe name="width-late" />;
  });
