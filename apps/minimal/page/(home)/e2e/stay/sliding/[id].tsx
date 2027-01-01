import { GrowingRoom } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack" })
  .param("id", String)
  .render(({ id }) => <GrowingRoom id={id} />);
