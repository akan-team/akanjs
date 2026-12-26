// macOS and Windows (the manifest): the shell asks the store (native/desktop/src/review.rs, win/review.rs).
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, externalOpenAllowed } from "../../../packages/desktop/src/plugin.ts";
import type { StoreReviewApi, StoreReviewResult } from "./index.ts";

const STORE_ID = /^[0-9a-z]{8,20}$/i;

export default defineDesktopPlugin<StoreReviewApi>({
  id: "store-review",
  methods: {
    async request(_args, ctx) {
      const args = { window: ctx.window, sandboxed: ctx.app.sandboxed === true };
      return (await ctx.shell("review.request", args)) as StoreReviewResult;
    },
    async openPage(args, ctx) {
      const { productId } = args ?? {};
      if (typeof productId !== "string" || !STORE_ID.test(productId))
        throw new AkanNativeError("INVALID_ARGS", "productId must be a Store ID, such as 9WZDNCRFHVJL");
      if (!externalOpenAllowed())
        throw new AkanNativeError("NOT_ALLOWED", "at most one URL per second leaves the app; try again later");
      await ctx.shell("shell.open", { url: `ms-windows-store://review/?ProductId=${productId}` });
    },
  },
});
