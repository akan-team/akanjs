import { layout } from "akanjs/client";
import { Link } from "akanjs/ui";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default layout()
  .config({ keep: true })
  .guard(async () => {
    await wait(300);
  })
  .loading(({ children }) => children ?? <p data-e2e="turn-blank">blank</p>)
  .render(async ({ children }) => {
    await wait(30);
    return (
      <>
        {children}
        <nav>
          {["a", "b", "c"].map((tab) => (
            <Link key={tab} replace data-e2e={`tab-${tab}`} href={`/e2e/turn/${tab}`}>
              {tab}
            </Link>
          ))}
        </nav>
      </>
    );
  });
