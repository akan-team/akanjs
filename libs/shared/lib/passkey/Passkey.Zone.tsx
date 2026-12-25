"use client";
import { type cnst, msg, Passkey, st, usePage } from "@libs/shared/client";
import { passkeyPromptMinutes } from "@libs/shared/common";
import { buttonRecipe } from "@libs/util/ui";
import { cn } from "akanjs/client";
import type { ClientInit } from "akanjs/fetch";
import { Load } from "akanjs/ui";
import { type PasskeyAssertion, useInterval, usePasskey } from "akanjs/webkit";
import { useEffect, useState } from "react";
import { BiKey } from "react-icons/bi";

interface SigninProps {
  className?: string;
  redirect: string;
  replace?: boolean;
}
export const Signin = ({ className, redirect, replace = false }: SigninProps) => {
  const { l } = usePage();
  const { isSupported, get } = usePasskey();
  const prompt = st.use.passkeySigninPrompt();
  const ticket = prompt?.ticket;
  const options = prompt?.options as PublicKeyCredentialRequestOptionsJSON;
  const [isAsking, setIsAsking] = useState(false);
  const signin = async (answer: PasskeyAssertion | null) => {
    if (answer && ticket) await st.do.signinWithPasskey({ ticket, answer, redirect, replace });
  };
  useEffect(() => {
    if (isSupported && !prompt) void st.do.startPasskeySignin();
  }, [isSupported, !prompt]);
  //? The server drops an unused ticket after a while, and the autofill offer rests on one for as long as the page does.
  useInterval(() => (ticket && !isAsking ? st.do.startPasskeySignin() : undefined), passkeyPromptMinutes * 60_000);
  useEffect(() => {
    if (!ticket || isAsking) return;
    void get(options, { autofill: true })
      .then(signin)
      .catch(() => undefined);
  }, [ticket, isAsking]);
  if (!isSupported || !ticket) return null;
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "outline" }, ["w-full gap-2", className])}
      disabled={isAsking}
      onClick={async () => {
        setIsAsking(true);
        const answer = await get(options).catch(() => {
          msg.error("passkey.failed");
          return null;
        });
        await signin(answer).finally(() => setIsAsking(false));
      }}
    >
      <BiKey aria-hidden /> {l("passkey.signin")}
    </button>
  );
};

interface ListProps {
  className?: string;
  init: ClientInit<"passkey", cnst.LightPasskey>;
  isOwn?: boolean;
}
export const List = ({ className, init, isOwn = false }: ListProps) => {
  const { l } = usePage();
  return (
    <Load.Units
      className={cn("flex w-full flex-col divide-y divide-border", className)}
      init={init}
      empty={<p className="py-4 text-muted-foreground">{l("passkey.empty")}</p>}
      renderItem={(passkey) => (
        <div key={passkey.id} className="flex items-center gap-2 py-3">
          <Passkey.Unit.Row className="flex-1" passkey={passkey} />
          {isOwn ? (
            <>
              <Passkey.Util.Rename passkeyId={passkey.id} />
              <Passkey.Util.RemoveOwn passkeyId={passkey.id} name={passkey.name} />
            </>
          ) : (
            <Passkey.Util.Remove passkeyId={passkey.id} name={passkey.name} />
          )}
        </div>
      )}
    />
  );
};

interface SelfProps {
  className?: string;
  init: ClientInit<"passkey", cnst.LightPasskey>;
}
export const Self = ({ className, init }: SelfProps) => {
  return (
    <div className={cn("flex w-full flex-col gap-4", className)}>
      <List init={init} isOwn />
      <Passkey.Util.Add className="self-start" />
    </div>
  );
};
