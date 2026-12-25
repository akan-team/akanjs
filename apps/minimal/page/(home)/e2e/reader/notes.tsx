import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", cache: true, bottomInset: 64 })
  .head(<title>Reader notes</title>)
  .render(() => (
    <main>
      <h1>Notes</h1>
      <input aria-label="note" className="border border-border bg-background" />
    </main>
  ));
