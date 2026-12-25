"use client";
import { st, usePage } from "@libs/shared/client";
import { Auth, Field } from "@libs/shared/ui";
import { buttonRecipe } from "@libs/util/ui";
import { usePushNotification } from "@libs/util/webkit";
import { cn } from "akanjs/client";
import { formatPhone, isEmail, isPhoneNumber } from "akanjs/common";
import { Input, Link, Popconfirm, Switch } from "akanjs/ui";
import { type ReactNode, useEffect, useState } from "react";
import { AiOutlineClose, AiOutlineEdit, AiOutlineSave } from "react-icons/ai";

export {
  Activate,
  ChangePassword,
  PhoneSignRoute,
  ResendEmailCodeInPrepareUser,
  ResendPhoneCodeForSetPhoneInPrepareUser,
  ResendPhoneCodeForSignin,
  SigninWithPhoneCode,
  VerifyEmailInPrepareUser,
  VerifyPhoneInPrepareUser,
} from "../_sign/Sign.Util";
export { ForgotPassword, SetPasswordWithPhone, SignInPassword, SSOButtons } from "../_sign/Sign.Zone";

interface SignoutProps {
  className?: string;
  href?: string;
  children: ReactNode;
}
export const Signout = ({ className, href, children }: SignoutProps) => {
  st.tool("signout", { confirm: true })
    .desc("Sign out of this account.")
    .exec(() => st.do.logout());
  return (
    <Link className={className} href={href} onClick={() => void st.do.logout()}>
      {children}
    </Link>
  );
};

export const TokenRefresh = () => <Auth.TokenRefresh scope="user" onRefresh={() => st.do.refreshUserSession()} />;

interface PushNotificationSwitchProps {
  className?: string;
}

export const PushNotificationSwitch = ({ className }: PushNotificationSwitchProps) => {
  const pushNotification = usePushNotification();
  const deviceToken = st.use.deviceToken();
  const pushRegistered = st.use.pushRegistered();
  const checked = pushRegistered === true;

  // The token list is on a secret field, so the switch cannot read its own state off `self` — it asks the
  // server once for this one device.
  useEffect(() => {
    const load = async () => {
      const permission = await pushNotification.getPermission();
      const pushToken = permission === "granted" ? await pushNotification.getToken() : undefined;
      await st.do.loadPushState(pushToken?.token ?? null, permission);
    };
    void load();
  }, []);

  const toggle = async (on: boolean) => {
    if (!on) {
      if (deviceToken) await st.do.unregisterPushToken(deviceToken);
      return;
    }
    const pushToken = await pushNotification.register();
    if (!pushToken) {
      await st.do.loadPushState(null, await pushNotification.getPermission());
      return;
    }
    await st.do.registerPushToken(pushToken);
  };

  st.tool("setPushNotification", {
    guard: ({ on }) => (on === checked ? `Already ${on ? "on" : "off"}.` : true),
  })
    .desc("Turn push notifications on or off for this device.")
    .arg("on", Boolean)
    .exec(toggle);
  return (
    <div className={className}>
      <Switch checked={checked} onChange={toggle} />
    </div>
  );
};

interface AdminFieldProps {
  className?: string;
  label: string;
  saved: string | null;
  isValid: (value: string) => boolean;
  onSave: (value: string) => Promise<void>;
  note?: ReactNode;
  renderInput: (input: {
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
    onPressEnter: () => Promise<void>;
  }) => ReactNode;
}
const AdminField = ({ className, label, saved, isValid, onSave, note, renderInput }: AdminFieldProps) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const canSave = !isSaving && draft !== null && draft !== saved && isValid(draft);
  const save = async () => {
    if (!canSave) return;
    setIsSaving(true);
    try {
      await onSave(draft);
      setDraft(null);
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <span className="w-24">{label}</span>
      {renderInput({
        value: draft ?? saved ?? "",
        disabled: draft === null || isSaving,
        onChange: setDraft,
        onPressEnter: save,
      })}
      {draft === null ? (
        <button
          type="button"
          className={buttonRecipe({ variant: "default" })}
          onClick={() => {
            setDraft(saved ?? "");
          }}
        >
          <AiOutlineEdit />
        </button>
      ) : (
        <>
          <button type="button" className={buttonRecipe({ variant: "primary" })} disabled={!canSave} onClick={save}>
            <AiOutlineSave />
          </button>
          <button
            type="button"
            className={buttonRecipe({ variant: "outline" })}
            disabled={isSaving}
            onClick={() => {
              setDraft(null);
            }}
          >
            <AiOutlineClose />
          </button>
          {note}
        </>
      )}
    </div>
  );
};

const PasskeysRemovedNote = () => {
  const { l } = usePage();
  const userId = st.use.user()?.id;
  const num = st.use.passkeyNumOfUser();
  useEffect(() => {
    if (userId) void st.do.countPasskeysOfUser(userId);
  }, [userId]);
  return num ? <p className="w-full text-sm text-warning">{l("passkey.removedByMove", { num })}</p> : null;
};

interface SetAccountIdByAdminProps {
  className?: string;
  accountId: string | null;
}
export const SetAccountIdByAdmin = ({ className, accountId }: SetAccountIdByAdminProps) => {
  const { l } = usePage();
  const [changedId, setChangedId] = useState<string | null>(null);
  const saved = changedId ?? accountId;
  const isValid = (value: string) => value.length >= 4 && (!isEmail(saved) || isEmail(value));
  const save = async (next: string) => {
    await st.do.setAccountIdByAdmin(next);
    setChangedId(next);
  };
  st.tool("setAccountIdByAdmin", {
    confirm: "Change the sign-in id of this account? The passkeys its member has are removed.",
    guard: ({ accountId: next }) =>
      typeof next !== "string" || next.length < 4
        ? "An account id is at least four characters."
        : isEmail(saved) && !isEmail(next)
          ? "This account signs in with an email, so the new id has to be an email too."
          : true,
  })
    .desc("Change the account id this user signs in with.")
    .arg("accountId", String)
    .exec(save);
  return (
    <AdminField
      className={className}
      label={l("user.accountId")}
      saved={saved}
      isValid={isValid}
      onSave={save}
      note={saved ? <PasskeysRemovedNote /> : null}
      renderInput={(input) => (
        <Input
          {...input}
          autoCapitalize="none"
          inputMode="email"
          placeholder="-"
          validate={(value) => (value !== saved && isValid(value)) || l("user.setAccountIdByAdminInvalid")}
        />
      )}
    />
  );
};

interface SetPasswordByAdminProps {
  className?: string;
}
// XXX: no tool here. Every other admin edit on this screen changes what an account *is*; overwriting its
// password changes who can *be* it, with no notice to the person who owns it. That is account takeover, so it
// stays a thing an operator does by hand.
export const SetPasswordByAdmin = ({ className }: SetPasswordByAdminProps) => {
  const { l } = usePage();
  const isValid = (value: string) => value.length >= 8 && value.length <= 20;
  return (
    <AdminField
      className={className}
      label={l("user.password")}
      saved={null}
      isValid={isValid}
      onSave={(password) => st.do.setPasswordByAdmin(password)}
      renderInput={(input) => (
        <Input.Password
          {...input}
          placeholder="********"
          validate={(value) => isValid(value) || l("user.setPasswordByAdminInvalid")}
        />
      )}
    />
  );
};

interface SetPhoneByAdminProps {
  className?: string;
  phone: string | null;
}
export const SetPhoneByAdmin = ({ className, phone }: SetPhoneByAdminProps) => {
  const { l } = usePage();
  const [changedPhone, setChangedPhone] = useState<string | null>(null);
  const save = async (next: string) => {
    await st.do.setPhoneByAdmin(next);
    setChangedPhone(next);
  };
  st.tool("setPhoneByAdmin", {
    confirm: "Change the verified phone number of this account? The passkeys its member has are removed.",
    guard: ({ phone: next }) =>
      typeof next !== "string" || !isPhoneNumber(formatPhone(next))
        ? "That is not a phone number this account can verify with."
        : true,
  })
    .desc("Change the phone number this user verifies with.")
    .arg("phone", String)
    .exec((next) => save(formatPhone(next)));
  return (
    <AdminField
      className={className}
      label={l("user.phone")}
      saved={changedPhone ?? phone}
      isValid={isPhoneNumber}
      onSave={save}
      note={(changedPhone ?? phone) ? <PasskeysRemovedNote /> : null}
      renderInput={({ onChange, ...input }) => (
        <Input
          {...input}
          placeholder="-"
          onChange={(value) => {
            onChange(formatPhone(value));
          }}
          validate={(value) => isPhoneNumber(value) || l("user.setPhoneByAdminInvalid")}
        />
      )}
    />
  );
};

interface VerifyEmailProps {
  className?: string;
}
export const VerifyEmail = ({ className }: VerifyEmailProps) => {
  const { l } = usePage();
  const emailToVerify = st.use.emailToVerify();
  const emailToVerifyCode = st.use.emailToVerifyCode();
  const emailToVerifySentTo = st.use.emailToVerifySentTo();
  const isSent = !!emailToVerifySentTo && emailToVerifySentTo === emailToVerify;
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex items-start gap-2">
        <Field.Email
          className="min-w-0 flex-1"
          nullable
          placeholder={l("user.emailPlaceholder")}
          value={emailToVerify}
          onChange={st.do.setEmailToVerify}
        />
        <button
          type="button"
          className={buttonRecipe({ variant: isSent ? "default" : "primary" }, "whitespace-nowrap")}
          disabled={!isEmail(emailToVerify)}
          onClick={() => void st.do.requestEmailCodeInActiveUser()}
        >
          {isSent ? l("user.resendEmailCode") : l("user.sendEmailCode")}
        </button>
      </div>
      {isSent ? (
        <div className="flex items-start gap-2">
          <Field.Text
            className="min-w-0 flex-1"
            minlength={6}
            maxlength={6}
            placeholder={l("user.verifyEmailCodePlaceholder")}
            value={emailToVerifyCode}
            onChange={st.do.setEmailToVerifyCode}
          />
          <button
            type="button"
            className={buttonRecipe({ variant: "primary" }, "whitespace-nowrap")}
            disabled={emailToVerifyCode.length !== 6}
            onClick={() => void st.do.verifyEmailInActiveUser()}
          >
            {l("user.verifyEmailSubmit")}
          </button>
        </div>
      ) : null}
    </div>
  );
};

interface RemoveVerifiedEmailProps {
  className?: string;
  email: string;
}
export const RemoveVerifiedEmail = ({ className, email }: RemoveVerifiedEmailProps) => {
  const { l } = usePage();
  return (
    <Popconfirm
      title={l("user.removeVerifiedEmailConfirm", { email })}
      description={l("user.removeVerifiedEmailConfirmDesc")}
      okText={l("user.removeVerifiedEmail")}
      onConfirm={() => void st.do.removeVerifiedEmailOfSelf(email)}
      triggerClassName={buttonRecipe({ variant: "ghost", size: "sm" }, className)}
    >
      {l("user.removeVerifiedEmail")}
    </Popconfirm>
  );
};
