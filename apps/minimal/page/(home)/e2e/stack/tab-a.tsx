import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ cache: true, transition: "none", gesture: false })
  .head(<title>Tab A</title>)
  .render(() => <StackProbe name="tab-a" />);
