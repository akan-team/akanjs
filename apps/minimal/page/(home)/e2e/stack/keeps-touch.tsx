import { KeepsTouch } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .render(() => <KeepsTouch />);
