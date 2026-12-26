import { join } from "node:path";
import { checkFlag, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { DesktopAccountOwner } from "./desktopAccount.ts";
import type { AccountApi } from "./index.ts";

export function createDesktopAccount() {
  let owner: DesktopAccountOwner | null = null;
  const opened = () => {
    if (!owner) throw new Error("the account plugin was not set up");
    return owner;
  };
  return defineDesktopPlugin<AccountApi>({
    id: "account",
    setup(ctx) {
      // A debug build runs beside the release app, which has the same folder.
      owner = new DesktopAccountOwner(join(ctx.appLocalDataDir, ctx.dev ? "account-dev.json" : "account.json"));
    },
    methods: {
      set(args) {
        const { account, signedOut } = checkObject(args);
        if (account !== null && typeof account !== "string") throw invalidArgs("account is a string or null");
        opened().set(account || null, checkFlag(signedOut, "signedOut"));
      },
      left: () => ({ left: opened().left() }),
    },
  });
}

export default createDesktopAccount();
