import { fetch } from "@apps/minimal/client";
import { LineProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none" })
  .render(async () => (
    <LineProbe name="line-next" read={await fetch.benchEcho(`next-${Date.now()}`)} to="/e2e/line/home" />
  ));
