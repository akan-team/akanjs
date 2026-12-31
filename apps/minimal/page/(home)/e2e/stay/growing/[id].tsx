import { GrowingRoom } from "@apps/minimal/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", remount: false })
  .param("id", String)
  .search("written", String)
  .render(async ({ id }) => {
    const { __e2eMs: ms } = globalThis as { __e2eMs?: { [id: string]: number } };
    await new Promise((resolve) => setTimeout(resolve, ms?.[id] ?? 100));
    return <GrowingRoom key={id} id={id} />;
  });
