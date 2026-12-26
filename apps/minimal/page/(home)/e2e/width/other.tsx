import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none" })
  .render(() => <StackProbe name="width-other" />);
