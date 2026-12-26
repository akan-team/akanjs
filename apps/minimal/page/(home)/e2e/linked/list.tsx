import { OwnMove, StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .render(() => (
    <>
      <StackProbe name="linked-list" itemId="list" />
      <OwnMove kind="leaves" />
    </>
  ));
