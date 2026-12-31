import { StackProbe } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", remount: false })
  .param("id", String)
  .guard(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  })
  .render(async ({ id }) => {
    const host = globalThis as { __e2eReads?: string[] };
    (host.__e2eReads ??= []).push(id);
    await new Promise((resolve) => setTimeout(resolve, id === "a" ? 400 : 100));
    return (
      <div className="h-[300vh]">
        <StackProbe name="stay-room" itemId={id} />
      </div>
    );
  });
