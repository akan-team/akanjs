import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "none", cache: true, bottomInset: 64 })
  .head(<title>Reader list</title>)
  .render(() => (
    <main>
      <h1>List</h1>
      {Array.from({ length: 40 }, (_, idx) => (
        <Link key={idx} className="block p-3" data-e2e={`open-${idx}`} href={`/e2e/reader/item/${idx}`}>
          {`Open ${idx}`}
        </Link>
      ))}
    </main>
  ));
