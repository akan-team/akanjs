import { layout, scriptNonce } from "akanjs/client";

export default layout()
  .head(() => <style nonce={scriptNonce()}>{":root{--e2e-sale:on}"}</style>)
  .render(({ children }) => children);
