import { layout } from "akanjs/client";
import { Link } from "akanjs/ui";

export default layout()
  .config({ keep: true })
  .render(({ children }) => (
    <>
      {children}
      <nav className="fixed inset-x-0 bottom-0 flex gap-4 bg-background">
        {["home", "detail", "late", "other"].map((name) => (
          <Link key={name} data-e2e={`go-${name}`} pendingClassName="font-bold" href={`/e2e/width/${name}`}>
            {name}
          </Link>
        ))}
      </nav>
    </>
  ));
