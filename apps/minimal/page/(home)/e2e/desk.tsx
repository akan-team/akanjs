import { e2eVisitor } from "@apps/minimal/common";
import { StackProbe } from "@apps/minimal/ui";
import { page, router } from "akanjs/client";

export default page()
  .config({ transition: "none", cache: true })
  .loading(() => <p data-e2e="wait">loading</p>)
  .render(async () => {
    const self = await e2eVisitor.read("desk");
    if (!e2eVisitor.isSignedIn()) router.replace("/e2e/signin");
    return <StackProbe name="desk" itemId={self.id} />;
  });
