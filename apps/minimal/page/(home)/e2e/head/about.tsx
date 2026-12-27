import { page } from "akanjs/client";

export default page()
  .config({ transition: "none", rscPatchHeadSafe: true })
  .head(<title>about</title>)
  .render(() => <h1 data-e2e="shown">about</h1>);
