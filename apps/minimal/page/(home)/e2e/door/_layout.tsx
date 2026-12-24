import { e2eVisitor } from "@apps/minimal/common";
import { layout, router } from "akanjs/client";

export default layout()
  .guard(() => {
    if (!e2eVisitor.isSignedIn()) router.replace("/e2e/signin");
  })
  .loading(({ children }) => children ?? <p data-e2e="wait">loading</p>)
  .render(({ children }) => <main data-e2e="door">{children}</main>);
