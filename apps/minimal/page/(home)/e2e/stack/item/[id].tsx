import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .param("id", String)
  .head(({ id }) => <title>{`Item ${id}`}</title>)
  .render(({ id }) => <StackProbe name="item" itemId={id} />);
