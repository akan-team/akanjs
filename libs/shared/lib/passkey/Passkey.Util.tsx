"use client";
import { fetch, msg, Passkey, st, usePage } from "@libs/shared/client";
import { buttonRecipe } from "@libs/util/ui";
import { Button, Input, Loading, Modal, Model } from "akanjs/ui";
import { usePasskey } from "akanjs/webkit";
import { useEffect, useState } from "react";
import { BiEdit, BiKey, BiTrash } from "react-icons/bi";

interface AddProps {
  className?: string;
}
export const Add = ({ className }: AddProps) => {
  const { l } = usePage();
  const { isSupported, create } = usePasskey();
  const passkeyAdding = st.use.passkeyAdding();
  const passkeyPrompt = st.use.passkeyPrompt();
  const [isCreating, setIsCreating] = useState(false);
  useEffect(() => {
    if (passkeyAdding && !passkeyPrompt) void st.do.startPasskey();
  }, [passkeyAdding, !passkeyPrompt]);
  if (!isSupported) return null;
  const { ticket, asks } = passkeyPrompt ?? {};
  const createOnDevice = async () => {
    await st.do.renewPasskeyPrompt();
    const { ticket, options } = st.get().passkeyPrompt ?? {};
    if (!ticket) return;
    const answer = await create(options as PublicKeyCredentialCreationOptionsJSON).catch(
      ({ code }: { code?: string }) => {
        msg.error(code === "passkeyHeldHere" ? "passkey.heldHere" : "passkey.failed");
        return null;
      },
    );
    if (answer) await st.do.addPasskey(ticket, answer);
  };
  return (
    <>
      <button
        type="button"
        className={buttonRecipe({ variant: "outline" }, ["gap-2", className])}
        onClick={() => {
          st.do.setPasskeyPrompt(null);
          st.do.setPasskeyAdding(true);
        }}
      >
        <BiKey aria-hidden /> {l("passkey.add")}
      </button>
      <Modal title={l("passkey.add")} open={passkeyAdding} onCancel={() => st.do.setPasskeyAdding(false)}>
        {asks === "password" ? <AskPassword onSubmit={(password) => st.do.startPasskey(password)} /> : null}
        {asks === "signin" ? <p className="py-4">{l("passkey.askSignin")}</p> : null}
        {!passkeyPrompt ? <Loading.Area /> : null}
        {ticket ? (
          <div className="flex flex-col gap-4 py-2">
            <p>{l("passkey.addDesc")}</p>
            <button
              type="button"
              className={buttonRecipe({ variant: "primary" }, "w-full")}
              disabled={isCreating}
              onClick={() => {
                setIsCreating(true);
                void createOnDevice().finally(() => setIsCreating(false));
              }}
            >
              {l("passkey.create")}
            </button>
          </div>
        ) : null}
      </Modal>
    </>
  );
};

interface AskPasswordProps {
  onSubmit: (password: string) => Promise<void>;
}
const AskPassword = ({ onSubmit }: AskPasswordProps) => {
  const { l } = usePage();
  const [password, setPassword] = useState("");
  return (
    //? Security: a password manager may send the form past `onSubmit`, and a GET would write the password into the address.
    <form
      className="flex flex-col gap-4 py-2"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (password) void onSubmit(password);
      }}
    >
      <p>{l("passkey.askPassword")}</p>
      <Input.Password
        className="w-full"
        inputClassName="w-full"
        name="password"
        autoComplete="current-password"
        aria-label={l("user.password")}
        value={password}
        onChange={setPassword}
        validate={() => true}
      />
      <button type="submit" className={buttonRecipe({ variant: "primary" }, "w-full")} disabled={!password}>
        {l("passkey.continue")}
      </button>
    </form>
  );
};

interface RenameProps {
  passkeyId: string;
}
export const Rename = ({ passkeyId }: RenameProps) => {
  const { l } = usePage();
  return (
    <Model.Edit
      slice={fetch.slice.passkey}
      modelId={passkeyId}
      modal={`rename-${passkeyId}`}
      renderTitle={() => l("passkey.rename")}
      trigger={
        <button
          type="button"
          className={buttonRecipe({ variant: "ghost", size: "sm", shape: "square" })}
          aria-label={l("passkey.rename")}
        >
          <BiEdit aria-hidden />
        </button>
      }
    >
      <Passkey.Template.General />
    </Model.Edit>
  );
};

interface RemoveOwnProps {
  passkeyId: string;
  name: string;
}
export const RemoveOwn = ({ passkeyId, name }: RemoveOwnProps) => {
  const { l } = usePage();
  const passkeyRemoving = st.use.passkeyRemoving();
  const asks = st.use.passkeyRemovalAsks();
  return (
    <>
      <RemoveButton
        onClick={() => {
          st.do.setPasskeyRemovalAsks(null);
          st.do.setPasskeyRemoving(passkeyId);
        }}
      />
      <Modal
        title={l("base.removeModel", { model: l("passkey.modelName") })}
        open={passkeyRemoving === passkeyId}
        onCancel={() => st.do.setPasskeyRemoving(null)}
      >
        <RemoveDesc name={name} />
        {asks === "password" ? <AskPassword onSubmit={(password) => st.do.removePasskeyOfSelf(password)} /> : null}
        {asks === "signin" ? <p className="py-4">{l("passkey.askSignin")}</p> : null}
        {!asks ? (
          <Button variant="destructive" className="w-full" onClick={() => st.do.removePasskeyOfSelf()}>
            {l("base.removeModel", { model: l("passkey.modelName") })}
          </Button>
        ) : null}
      </Modal>
    </>
  );
};

interface RemoveProps {
  passkeyId: string;
  name: string;
}
export const Remove = ({ passkeyId, name }: RemoveProps) => {
  return (
    <Model.Remove
      className="contents"
      slice={fetch.slice.passkey}
      modelId={passkeyId}
      name={name}
      irreversible
      description={<RemoveDesc name={name} />}
    >
      <RemoveButton />
    </Model.Remove>
  );
};

interface RemoveDescProps {
  name: string;
}
const RemoveDesc = ({ name }: RemoveDescProps) => {
  const { l } = usePage();
  return (
    <div className="flex flex-col gap-2 py-4">
      <div className="font-medium">{name}</div>
      <p>{l("passkey.removeDesc")}</p>
    </div>
  );
};

interface RemoveButtonProps {
  onClick?: () => void;
}
const RemoveButton = ({ onClick }: RemoveButtonProps) => {
  const { l } = usePage();
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "ghost", size: "sm", shape: "square" }, "text-destructive")}
      aria-label={l("base.remove")}
      onClick={onClick}
    >
      <BiTrash aria-hidden />
    </button>
  );
};
