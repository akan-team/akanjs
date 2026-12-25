"use client";
import { st, usePage, User } from "@libs/shared/client";
import { Field, LeaveInfo as LeaveSurvey, Only } from "@libs/shared/ui";
import { buttonRecipe, CodeInput } from "@libs/util/ui";
import { cn } from "akanjs/client";
import { isEmail, isPhoneNumber } from "akanjs/common";
import { Input, Layout } from "akanjs/ui";
import { useEffect, useRef } from "react";

export { LeaveTypeStep, Reason, Satisfaction, Voc } from "../../ui/UserLeave";
export {
  GeneratePrepareUserWithAccountId,
  SubmitAccountId,
  SubmitPassword,
  SubmitPhone,
  SubmitPolicy,
} from "../_sign/Sign.Util";

interface LeaveInfoProps {
  className?: string;
  redirect?: string;
  leaveReasons?: string[];
  comeBackReasons?: string[];
}
export const LeaveInfo = ({ redirect, ...props }: LeaveInfoProps) => {
  return <LeaveSurvey {...props} onLeave={() => st.do.removeSelf({ redirect })} />;
};

interface GeneralProps {
  className?: string;
}

export const General = ({ className }: GeneralProps) => {
  const user = st.use.user();
  const userForm = st.use.userForm();
  const { l } = usePage();
  return (
    <Layout.Template className={className}>
      <Field.Text
        label={l("user.name")}
        desc={l("user.name.desc")}
        value={userForm.name}
        onChange={st.do.setNameOnUser}
      />
      {user ? (
        <Only.Admin>
          <User.Util.SetAccountIdByAdmin accountId={user.accountId} />
          <User.Util.SetPasswordByAdmin />
          <User.Util.SetPhoneByAdmin phone={user.phone} />
        </Only.Admin>
      ) : null}
    </Layout.Template>
  );
};

interface PhoneProps {
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  userId?: string;
  redirect?: string;
  /** With both, Enter does what `PhoneSignRoute` does: a known number signs in, a new one starts a sign-up. */
  signinHref?: string;
  signupHref?: string;
}
export const Phone = ({
  className,
  inputClassName,
  placeholder,
  userId,
  redirect,
  signinHref,
  signupHref,
}: PhoneProps) => {
  const { l } = usePage();
  const phone = st.use.phone();
  const inputRef = useRef<HTMLInputElement>(null);
  const path = st.use.path();
  useEffect(() => {
    inputRef.current?.focus();
  }, [path]);
  return (
    <Input
      inputRef={inputRef}
      type="tel"
      autoComplete="tel"
      aria-label={placeholder ?? l("user.phonePlaceholder")}
      maxLength={13}
      className={className}
      inputClassName={inputClassName}
      placeholder={placeholder ?? l("user.phonePlaceholder")}
      value={phone}
      onChange={st.do.setPhone}
      onPressEnter={() => {
        if (!isPhoneNumber(phone)) return;
        if (userId) void st.do.setPhoneInPrepareUser(userId, phone, { redirect });
        else if (signinHref && signupHref) void st.do.startPhoneSign({ signinHref, signupHref });
      }}
      validate={(value) => true}
    />
  );
};

interface PhoneCodeProps {
  className?: string;
  submitOnComplete?: boolean;
}
export const PhoneCode = ({ className, submitOnComplete = true }: PhoneCodeProps) => {
  const { l } = usePage();
  const phoneCode = st.use.phoneCode();
  return (
    <div className={cn("w-full pb-4", className)}>
      <CodeInput
        label={l.trans({ en: "Verification code", ko: "인증번호" })}
        submitOnComplete={submitOnComplete}
        unitStyle="underline"
        value={phoneCode}
        onChange={st.do.setPhoneCode}
        maxNum={6}
      />
    </div>
  );
};

interface EmailCodeProps {
  className?: string;
  unitStyle?: "box" | "underline";
  unitClassName?: string;
}
export const EmailCode = ({ className, unitStyle = "underline", unitClassName }: EmailCodeProps) => {
  const { l } = usePage();
  const emailCode = st.use.emailCode();
  return (
    <div className={cn("w-full pb-4", className)}>
      <CodeInput
        label={l.trans({ en: "Verification code", ko: "인증번호" })}
        name="emailCode"
        unitStyle={unitStyle}
        unitClassName={unitClassName}
        value={emailCode}
        onChange={st.do.setEmailCode}
        maxNum={6}
      />
    </div>
  );
};

interface NameProps {
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  userId?: string;
  redirect?: string;
}

export const Name = ({ className, inputClassName, placeholder, onKeyDown, userId, redirect }: NameProps) => {
  const { l } = usePage();
  const userForm = st.use.userForm();
  return (
    <Input
      autoFocus
      inputStyleType="underline"
      className={className}
      inputClassName={inputClassName}
      placeholder={placeholder ?? l("user.namePlaceholder")}
      validate={(value: string) => (value.length >= 2 && value.length <= 20 ? true : l("user.nameLength"))}
      value={userForm.name ?? ""}
      onChange={st.do.setNameOnUser}
      onKeyDown={onKeyDown}
      onPressEnter={(_, event) => {
        if (event.nativeEvent.isComposing || !userId || !redirect) return;
        if (!userForm.name || userForm.name.length < 2) return;
        void st.do.setNameOfPrepareUser(userId, userForm.name, { redirect });
      }}
    />
  );
};

interface SubmitNameProps {
  userId: string;
  redirect: string;
  className?: string;
}
export const SubmitName = ({ userId, redirect, className }: SubmitNameProps) => {
  const { l } = usePage();
  const userForm = st.use.userForm();
  return (
    <button
      type="button"
      className={cn(buttonRecipe({ variant: "primary" }), className)}
      disabled={!userForm.name || userForm.name.length < 2}
      onClick={async () => {
        if (!userForm.name) return;
        await st.do.setNameOfPrepareUser(userId, userForm.name, { redirect });
      }}
    >
      {l("util.next")}
    </button>
  );
};

interface AccountIdProps {
  inputStyleType?: "underline" | "bordered" | "borderless";
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  redirect: string;
  requestEmailCode?: boolean;
  /** The sign-up already under way: Enter puts the address on it, as `SubmitAccountId` does, instead of opening one. */
  userId?: string;
}

export const AccountId = ({
  inputStyleType = "bordered",
  className,
  inputClassName,
  placeholder,
  redirect,
  requestEmailCode,
  userId,
}: AccountIdProps) => {
  const { l } = usePage();
  const accountId = st.use.accountId();
  return (
    <Input.Email
      autoFocus
      name="email"
      autoComplete="email"
      aria-label={placeholder ?? l("user.emailPlaceholder")}
      inputStyleType={inputStyleType}
      className={className}
      inputClassName={inputClassName}
      placeholder={placeholder ?? l("user.emailPlaceholder")}
      value={accountId}
      onChange={st.do.setAccountId}
      onPressEnter={() => {
        if (!accountId || !isEmail(accountId)) return;
        if (userId) void st.do.setAccountIdInPrepareUser(userId, { redirect });
        else void st.do.generatePrepareUserWithAccountId({ redirect, requestEmailCode });
      }}
      validate={(value) => isEmail(value)}
    />
  );
};

interface PasswordWithConfirmProps {
  className?: string;
  inputClassName?: string;
  hasLabel?: boolean;
  userId: string;
  redirect: string;
}
export const PasswordWithConfirm = ({
  className,
  inputClassName,
  hasLabel = true,
  userId,
  redirect,
}: PasswordWithConfirmProps) => {
  const { l } = usePage();
  const password = st.use.password();
  const passwordConfirm = st.use.passwordConfirm();
  return (
    <div className={cn("flex w-full flex-col gap-2", className)}>
      <Field.Password
        label={hasLabel ? l("user.password") : undefined}
        desc={hasLabel ? l("user.password.desc") : undefined}
        inputClassName={inputClassName}
        value={password}
        onChange={st.do.setPassword}
        showConfirm
        confirmValue={passwordConfirm}
        onChangeConfirm={st.do.setPasswordConfirm}
        onPressEnter={() => {
          if (!password || !passwordConfirm || password !== passwordConfirm) return;
          void st.do.setPasswordInPrepareUser(userId, { redirect });
        }}
      />
    </div>
  );
};

interface NicknameProps {
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  userId?: string;
  redirect?: string;
}
export const Nickname = ({ className, inputClassName, placeholder, userId, redirect }: NicknameProps) => {
  const { l } = usePage();
  const userForm = st.use.userForm();
  const isNicknameValid = !!userForm.nickname && userForm.nickname.length >= 2 && userForm.nickname.length <= 20;
  return (
    <Input
      autoFocus
      className={className}
      inputClassName={inputClassName}
      placeholder={placeholder ?? l("user.nicknamePlaceholder")}
      validate={(value: string | null) =>
        value && value.length >= 2 && value.length <= 20 ? true : l("user.nicknameLength")
      }
      value={userForm.nickname}
      onChange={st.do.setNicknameOnUser}
      onPressEnter={(_, event) => {
        if (event.nativeEvent.isComposing || redirect === undefined || !isNicknameValid) return;
        if (userId) void st.do.setNicknameOfPrepareUser(userId, { redirect });
        else void st.do.setNicknameOfSelf({ redirect });
      }}
    />
  );
};

interface SubmitNicknameOfPrepareUserProps {
  redirect: string;
  userId: string;
  className?: string;
}
export const SubmitNicknameOfPrepareUser = ({ redirect, userId, className }: SubmitNicknameOfPrepareUserProps) => {
  const { l } = usePage();
  const userForm = st.use.userForm();
  return (
    <button
      type="button"
      className={cn(buttonRecipe({ variant: "primary" }), className)}
      disabled={!userForm.nickname || userForm.nickname.length < 2 || userForm.nickname.length > 20}
      onClick={() => {
        void st.do.setNicknameOfPrepareUser(userId, { redirect });
      }}
    >
      {l("util.next")}
    </button>
  );
};

interface SubmitNicknameProps {
  redirect: string;
  className?: string;
}
export const SubmitNickname = ({ redirect, className }: SubmitNicknameProps) => {
  const { l } = usePage();
  const userForm = st.use.userForm();
  return (
    <button
      type="button"
      className={cn(buttonRecipe({ variant: "default" }), className)}
      disabled={!userForm.nickname || userForm.nickname.length < 2 || userForm.nickname.length > 20}
      onClick={() => {
        void st.do.setNicknameOfSelf({ redirect });
      }}
    >
      {l("util.next")}
    </button>
  );
};

interface ActivateByAdminProps {
  userId: string;
  className?: string;
}
export const ActivateByAdmin = ({ userId, className }: ActivateByAdminProps) => {
  const { l } = usePage();
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "primary" }, className)}
      onClick={() => {
        void st.do.activateUserByAdmin(userId);
      }}
    >
      {l("user.signal.activateUser")}
    </button>
  );
};
