import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "none", cache: true, bottomInset: 64 })
  .head(<title>Reader notes</title>)
  .render(() => (
    <main>
      <h1>Notes</h1>
      <Link data-e2e="fragment" href="#note">
        To the note
      </Link>
      <input id="note" aria-label="note" className="border border-border bg-background" />
    </main>
  ));
