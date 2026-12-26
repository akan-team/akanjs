import { Admin as AdminModule, fetch } from "@libs/shared/client";
import { signedInOf } from "@libs/shared/common";
import { getAccount } from "akanjs/client";
import { Load } from "akanjs/ui";

import { Bridge } from "./Bridge";

export const Admin = () => {
  const account = getAccount<{ me?: { id: string }; self?: { id: string } }>();
  return (
    <Load.Page
      of={() => null}
      loader={() => {
        const mePromise = signedInOf(async () => (account.me ? await fetch.me({ crystalize: false }) : null));
        return Promise.resolve({ mePromise });
      }}
      render={({ mePromise }) => (
        <>
          <Bridge mePromise={mePromise} meId={account.me?.id ?? null} />
          <AdminModule.Util.TokenRefresh />
        </>
      )}
    />
  );
};
