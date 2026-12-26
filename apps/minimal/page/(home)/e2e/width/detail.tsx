import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: { base: "stack", lg: "none" }, gesture: true })
  .render(() => <StackProbe name="width-detail" />);
