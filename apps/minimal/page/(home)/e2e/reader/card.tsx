import { fetch } from "@apps/minimal/client";
import { TakenClick } from "@apps/minimal/ui";
import { page } from "akanjs/client";
import { Link, Model, Popconfirm } from "akanjs/ui";

export default page()
  .config({ transition: "none", cache: true, bottomInset: 64 })
  .head(<title>Reader card</title>)
  .render(() => (
    <main>
      <h1>Card</h1>
      <Link data-e2e="card" className="flex flex-col items-start gap-4 p-4" href="/e2e/reader/notes">
        <span data-e2e="title">Notes of the trip</span>
        <Model.Remove modelId={"0".repeat(24)} slice={fetch.slice.memo}>
          <span data-e2e="remove">Remove</span>
        </Model.Remove>
        <Model.EditWrapper modelId={"0".repeat(24)} slice={fetch.slice.memo}>
          <span data-e2e="edit">Edit</span>
        </Model.EditWrapper>
        <Popconfirm title="Really?">
          <span data-e2e="ask">Ask</span>
        </Popconfirm>
        <TakenClick />
      </Link>
    </main>
  ));
