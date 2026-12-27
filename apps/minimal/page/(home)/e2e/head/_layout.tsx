import { e2eHead } from "@apps/minimal/common";
import { layout, scriptNonce } from "akanjs/client";

export default layout()
  .head(() => (
    <>
      <script nonce={scriptNonce()}>{e2eHead.ran(`layout at ${Date.now()}`)}</script>
      <script type="application/ld+json">{e2eHead.named("shop")}</script>
      <style nonce={scriptNonce()}>{":root{--e2e-head:shop}"}</style>
    </>
  ))
  .render(({ children }) => (
    <main>
      <output data-e2e="layout-drawn">{e2eHead.drawn("layout")}</output>
      {children}
    </main>
  ));
