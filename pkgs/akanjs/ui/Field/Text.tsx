"use client";
import { cn, usePage } from "akanjs/client";
import { formatPhone, isPhoneNumber } from "akanjs/common";
import { useFieldTool } from "akanjs/store";
import { memo, type ReactNode, useId } from "react";
import { agentAttrs } from "../agentAttrs";
import { Input, type InputStyleType } from "../Input";
import { type FieldInputProps, type FieldNameProps, FieldShell } from "./FieldShell";

export const lengthValidator =
  (
    l: (key: string, param?: Record<string, string | number>) => string,
    minlength: number,
    maxlength: number,
    validate?: (text: string) => boolean | string,
  ) =>
  (text: string) =>
    text.length < minlength
      ? l("base.textTooShortError", { minlength })
      : text.length > maxlength
        ? l("base.textTooLongError", { maxlength })
        : (validate?.(text) ?? true);

interface TextFieldProps extends FieldNameProps, FieldInputProps {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  value: string | null;
  onChange: (value: string) => void;
  inputClassName?: string;
  inputStyleType?: InputStyleType;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  transform?: (value: string) => string;
  validate?: (text: string) => boolean | string;
  minlength?: number;
  maxlength?: number;
  onPressEnter?: () => void;
}

interface TextLikeProps extends TextFieldProps {
  kind: "text" | "tel" | "area" | "email" | "password";
  controlClassName: string;
  rows?: number;
  nativeMaxLength?: number;
  maxlength: number;
  refuse?: (text: string) => string | null;
  after?: ReactNode;
}
const noTransform = (value: string) => value;
const TextLike = ({
  kind,
  controlClassName,
  rows,
  nativeMaxLength,
  refuse,
  after,
  label,
  desc,
  labelClassName,
  className,
  value,
  onChange,
  placeholder,
  nullable,
  disabled,
  minlength = nullable ? 0 : 2,
  maxlength,
  transform = noTransform,
  validate,
  onPressEnter,
  inputClassName,
  inputStyleType,
  autoComplete = kind === "email" || kind === "tel" ? kind : undefined,
  name,
  inputMode,
  enterKeyHint,
  "aria-label": ariaLabel,
}: TextLikeProps) => {
  useFieldTool(onChange, { transform, disabled });
  const { l } = usePage();
  const controlId = useId();
  const controlProps = {
    ...agentAttrs(onChange),
    id: controlId,
    autoComplete,
    name,
    inputMode,
    enterKeyHint,
    inputStyleType,
    value: value ?? "",
    nullable,
    placeholder,
    onChange: (value: string) => {
      onChange(transform(value));
    },
    disabled,
    className: controlClassName,
    inputClassName: cn("w-full focus:border-primary", inputClassName),
    validate: (text: string) => refuse?.(text) ?? lengthValidator(l, minlength, maxlength, validate)(text),
    onPressEnter,
  };
  const control =
    kind === "area" ? (
      <Input.TextArea {...controlProps} rows={rows} />
    ) : kind === "email" ? (
      <Input.Email {...controlProps} />
    ) : kind === "password" ? (
      <Input.Password {...controlProps} />
    ) : (
      <Input {...controlProps} type={kind === "tel" ? kind : undefined} maxLength={nativeMaxLength} />
    );
  return (
    <FieldShell
      aria-label={ariaLabel}
      htmlFor={controlId}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      {after === undefined ? (
        control
      ) : (
        <div className="flex flex-col gap-2">
          {control}
          {after}
        </div>
      )}
    </FieldShell>
  );
};

export type TextProps = TextFieldProps;
const TextField = ({ maxlength = 200, ...props }: TextProps) => (
  <TextLike {...props} kind="text" controlClassName="w-full" maxlength={maxlength} />
);
export const Text = /* @__PURE__ */ memo(TextField);

export interface TextAreaProps extends TextFieldProps {
  rows?: number;
}
const TextAreaField = ({ rows = 3, maxlength = 1000, ...props }: TextAreaProps) => (
  <TextLike {...props} kind="area" controlClassName="mb-0 h-full w-full" rows={rows} maxlength={maxlength} />
);
export const TextArea = /* @__PURE__ */ memo(TextAreaField);

export type EmailProps = TextFieldProps;
export const Email = ({ placeholder = "example@email.com", maxlength = 80, ...props }: EmailProps) => (
  <TextLike {...props} kind="email" controlClassName="mb-0 w-full" placeholder={placeholder} maxlength={maxlength} />
);

export type PhoneProps = TextFieldProps;
export const Phone = ({ minlength = 0, maxlength = 24, transform = formatPhone, ...props }: PhoneProps) => {
  const { l } = usePage();
  return (
    <TextLike
      {...props}
      kind="tel"
      controlClassName="w-full"
      nativeMaxLength={maxlength}
      minlength={minlength}
      maxlength={maxlength}
      transform={transform}
      refuse={(text) => (isPhoneNumber(text) ? null : l("base.phoneInvalidError"))}
    />
  );
};

export interface PasswordProps extends TextFieldProps {
  confirmValue?: string | null;
  onChangeConfirm?: (value: string) => void;
  showConfirm?: boolean;
}
export const Password = ({
  confirmValue,
  onChangeConfirm,
  showConfirm,
  placeholder,
  maxlength = 128,
  ...props
}: PasswordProps) => {
  const { l } = usePage();
  const { value, nullable, disabled, transform = noTransform, inputClassName, inputStyleType, onPressEnter } = props;
  return (
    <TextLike
      {...props}
      kind="password"
      controlClassName="w-full"
      placeholder={placeholder ?? l("base.password")}
      minlength={props.minlength ?? (nullable ? 0 : 8)}
      maxlength={maxlength}
      after={
        showConfirm ? (
          <Input.Password
            value={confirmValue ?? ""}
            nullable={nullable}
            placeholder={l("base.passwordConfirm")}
            aria-label={l("base.passwordConfirm")}
            autoComplete={props.autoComplete}
            onChange={(value) => onChangeConfirm?.(transform(value))}
            disabled={disabled}
            className="w-full"
            inputClassName={cn("w-full focus:border-primary", inputClassName)}
            inputStyleType={inputStyleType}
            validate={(text: string) => {
              if (value && text !== value) return l("base.passwordNotMatchError");
              else return true;
            }}
            onPressEnter={onPressEnter}
          />
        ) : null
      }
    />
  );
};
