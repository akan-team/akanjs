import { e2eHead } from "@apps/minimal/common";
import { page, scriptNonce } from "akanjs/client";

export default page()
  .param("itemId", String)
  .config({ transition: "none", rscPatchHeadSafe: true })
  .head(({ itemId }) => (
    <>
      <title>{itemId}</title>
      <script nonce={scriptNonce()}>{e2eHead.ran(itemId)}</script>
      <script async nonce={scriptNonce()} src={e2eHead.fileOf(e2eHead.ran(`tag of ${itemId}`))} />
      <script type="application/ld+json">{e2eHead.named(itemId)}</script>
    </>
  ))
  .render(({ itemId }) => <h1 data-e2e="shown">{itemId}</h1>);
