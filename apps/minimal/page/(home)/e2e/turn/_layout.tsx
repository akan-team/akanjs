import { layout } from "akanjs/client";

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
        <nav data-e2e="turn-bar">tabs</nav>
      </>
    );
  });
