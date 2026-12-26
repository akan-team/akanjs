import { OwnMove, StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true, cache: true, stackOn: "/e2e/linked/list" })
  .param("id", String)
  .search("from", String)
  .render(({ id }) => (
    <div className="h-[300vh]">
      <StackProbe name="linked-room" itemId={id} />
      <OwnMove kind="cleans" />
    </div>
  ));
