import { e2eVisitor } from "@apps/minimal/common";
import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", cache: true })
  .render(async () => {
    const self = await e2eVisitor.read("hall-home");
    return <StackProbe name="hall-home" itemId={self.id} />;
  });
