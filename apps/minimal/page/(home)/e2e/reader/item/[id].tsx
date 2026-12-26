import { page } from "akanjs/client";

export default page()
  .config({ transition: "stack", gesture: true })
  .param("id", String)
  .head(({ id }) => <title>{`Reader item ${id}`}</title>)
  .render(({ id }) => (
    <main>
      <h1>{`Item ${id}`}</h1>
    </main>
  ));
