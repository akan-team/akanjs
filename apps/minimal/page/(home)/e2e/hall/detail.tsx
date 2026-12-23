import { e2eVisitor } from "@apps/minimal/common";
import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .render(async () => {
    const self = await e2eVisitor.read("hall-detail");
    return <StackProbe name="hall-detail" itemId={self.id} />;
  });
