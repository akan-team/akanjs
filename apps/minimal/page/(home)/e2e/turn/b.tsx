import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ cache: true, transition: "none", gesture: false })
  .render(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return <StackProbe name="turn-b" />;
  });
