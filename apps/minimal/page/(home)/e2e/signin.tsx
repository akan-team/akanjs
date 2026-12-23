import { e2eVisitor } from "@apps/minimal/common";
import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none" })
  .render(async () => {
    await e2eVisitor.arrive();
    return <StackProbe name="signin" />;
  });
