import { fetch } from "@libs/shared/client";
import { signedInOf } from "@libs/shared/common";
import { getAccount } from "akanjs/client";
import { Load } from "akanjs/ui";

import { Bridge } from "./Bridge";
import { NotSentFiles } from "./NotSentFiles";
import { UserTokenRefresh } from "./UserTokenRefresh";

export const User = () => {
  const account = getAccount<{ me?: { id: string }; self?: { id: string } }>();
  return (
    <Load.Page
      of={() => null}
      loader={() => {
        const selfPromise = signedInOf(async () => (account.self ? await fetch.getSelf({ crystalize: false }) : null));
        return Promise.resolve({ selfPromise });
      }}
      render={({ selfPromise }) => (
        <>
          <Bridge selfPromise={selfPromise} selfId={account.self?.id ?? null} />
          <UserTokenRefresh />
          <NotSentFiles />
        </>
      )}
    />
  );
};
