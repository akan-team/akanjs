import { e2eVisitor } from "@apps/minimal/common";
import { layout, router } from "akanjs/client";

export default layout()
  .loading(({ children }) => children ?? <p data-e2e="wait">loading</p>)
  .render(async ({ children }) => {
    await e2eVisitor.arrive();
    if (!e2eVisitor.isSignedIn()) router.replace("/e2e/signin");
    return <main data-e2e="hall">{children}</main>;
  });
