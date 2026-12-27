import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", rscPatchHeadSafe: true })
  .head(<title>list</title>)
  .render(() => <h1 data-e2e="shown">list</h1>);
