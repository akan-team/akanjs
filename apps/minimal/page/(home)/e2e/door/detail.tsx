import { e2eVisitor } from "@apps/minimal/common";
import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .render(async () => {
    const self = await e2eVisitor.read("door-detail");
    return <StackProbe name="door-detail" itemId={self.id} />;
  });
