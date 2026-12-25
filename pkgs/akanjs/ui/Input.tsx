"use client";
import { cn, usePage } from "akanjs/client";
import { isEmail } from "akanjs/common";
import { useFieldTool } from "akanjs/store";
import React, {
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
  useId,
  useRef,
  useState,
} from "react";
import { AiOutlineEye, AiOutlineEyeInvisible } from "react-icons/ai";
import { afterOwn } from "./afterOwn";
import { agentAttrs } from "./agentAttrs";
import { createOverridableControl, joinIds } from "./controlName";
import { isEnterPress, isEscapePress } from "./enterPress";
import { inputRecipe } from "./recipe";
import { decimalMarkOf, isNumber, keypadOf, readNumber, stripFormat } from "./typedNumber";
import { useUiRecipe } from "./UiOverride";
import { useTypedText } from "./useTypedText";

const statusClassOf = (status: string, firstFocus: boolean) =>
  status === "error"
    ? "border-destructive"
    : !firstFocus && status === "warning"
      ? "border-warning"
      : status === "success"
        ? "border-success"
        : "";

const blurOnEscape =
  (
    onPressEnter?: (value: string, event: KeyboardEvent<HTMLInputElement>) => void,
    onPressEscape?: (e: KeyboardEvent<HTMLInputElement>) => void,
  ) =>
  (e: KeyboardEvent<HTMLInputElement>) => {
    if (onPressEnter && isEnterPress(e)) onPressEnter(e.currentTarget.value, e);
    if (isEscapePress(e)) {
      e.currentTarget.blur();
      onPressEscape?.(e);
    }
  };

const LeadingIcon = ({ icon, className }: { icon: ReactNode; className?: string }) => {
  if (!icon) return null;
  return (
    <div className={cn("absolute inset-y-0 inset-s-4 z-10 flex items-center justify-center", className)}>{icon}</div>
  );
};

export const invalidMessageOf = (
  skip: unknown,
  result: boolean | string | undefined,
  l: (key: "base.invalidValueError") => string,
) => (skip || result === true ? null : result === false ? l("base.invalidValueError") : result);

export type InputStyleType = "bordered" | "borderless" | "underline";
const styleTypeClassOf = (inputStyleType: InputStyleType | undefined) =>
  inputStyleType === "borderless"
    ? "border-transparent bg-transparent"
    : inputStyleType === "underline"
      ? "rounded-none border-0 border-b"
      : "";

interface InputStatusOptions {
  filled: boolean;
  nullable?: boolean;
  result: boolean | string | undefined;
}
const useInputStatus = ({ filled, nullable, result }: InputStatusOptions) => {
  const { l } = usePage();
  const messageId = useId();
  const [firstFocus, setFirstFocus] = useState(true);
  const status = filled ? (result === true ? "success" : "error") : nullable ? "empty" : "warning";
  return {
    messageId,
    firstFocus,
    statusClass: statusClassOf(status, firstFocus),
    invalidMessage: invalidMessageOf(!filled || firstFocus, result, l),
    onBlur: () => {
      if (firstFocus && filled) setFirstFocus(false);
    },
  };
};

interface InvalidMessageProps {
  id: string;
  message: ReactNode;
}
// Mounted while empty: a reader announces a change in a live region it already knows, not one that arrives with its text.
export const InvalidMessage = ({ id, message }: InvalidMessageProps) => (
  <div id={id} aria-live="polite" className="absolute -bottom-4">
    {message ? <div className="animate-fadeIn text-xs text-destructive">{message}</div> : null}
  </div>
);

/** Ties the message drawn under a control to the control, for as long as it shows. */
export const invalidAttrsOf = (describedBy: string | undefined, messageId: string, message: ReactNode) =>
  message
    ? { "aria-invalid": true as const, "aria-describedby": joinIds(describedBy, messageId) }
    : { "aria-describedby": describedBy };

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  inputStyleType?: InputStyleType;
  inputRef?: RefObject<HTMLInputElement | null>;
  value: string;
  /** Allows an empty value without the warning status. */
  nullable?: boolean;
  icon?: React.ReactNode;
  iconClassName?: string;
  inputClassName?: string;
  inputWrapperClassName?: string;
  onPressEnter?: (value: any, event: KeyboardEvent<HTMLInputElement>) => void;
  /** `true` is valid; `false` or a message string is invalid. */
  validate?: (value: string) => boolean | string;
  onChange?: (value: string, e?: ChangeEvent<HTMLInputElement>) => void;
  /** Called after Escape blurs the input. */
  onPressEscape?: (e: KeyboardEvent<HTMLInputElement>) => void;
};
const DefaultInput = ({
  className,
  nullable,
  inputRef,
  value,
  inputStyleType = "bordered",
  icon,
  iconClassName,
  inputClassName,
  inputWrapperClassName,
  onPressEnter,
  onPressEscape,
  onChange,
  validate,
  ...rest
}: InputProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  const validateResult = validate ? validate(value) : undefined;
  const inputBase = (useUiRecipe("input") ?? inputRecipe)();
  const { messageId, invalidMessage, onBlur } = useInputStatus({
    filled: !!value.length,
    nullable,
    result: validateResult,
  });
  const inputType = cn(inputBase, styleTypeClassOf(inputStyleType));

  return (
    <div className={cn("relative isolate flex items-center", className)}>
      {icon ? <div className={cn("flex items-center justify-center", iconClassName)}>{icon}</div> : null}
      <input
        {...rest}
        {...agentAttrs(onChange)}
        {...invalidAttrsOf(rest["aria-describedby"], messageId, invalidMessage)}
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange?.(e.target.value, e);
        }}
        onBlur={afterOwn(rest.onBlur, onBlur)}
        onKeyDown={afterOwn(rest.onKeyDown, blurOnEscape(onPressEnter, onPressEscape))}
        className={cn(
          "text-foreground outline-hidden duration-300 focus:border-primary focus:outline-hidden",
          inputType,
          inputClassName,
        )}
      />
      <div
        id={messageId}
        aria-live="polite"
        data-validate={!!validateResult}
        className="absolute -bottom-4 text-xs whitespace-nowrap text-destructive duration-300"
      >
        {invalidMessage}
      </div>
    </div>
  );
};

export type TextAreaProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "type" | "onChange" | "onPressEnter"
> & {
  inputStyleType?: InputStyleType;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  value: string;
  nullable?: boolean;
  inputClassName?: string;
  inputWrapperClassName?: string;
  onPressEnter?: (value: string, event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onChange?: (value: string, e?: ChangeEvent<HTMLTextAreaElement>) => void;
  validate: (value: string) => boolean | string;
  onPressEscape?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
};
const DefaultTextArea = ({
  className,
  nullable,
  inputRef,
  value,
  inputStyleType,
  inputClassName,
  inputWrapperClassName,
  onPressEnter,
  onPressEscape,
  onChange,
  validate,
  ...rest
}: TextAreaProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  const textareaBase = (useUiRecipe("input") ?? inputRecipe)({ kind: "area" });
  const { messageId, statusClass, invalidMessage, onBlur } = useInputStatus({
    filled: !!value.length,
    nullable,
    result: validate(value),
  });
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (onPressEnter && isEnterPress(e)) onPressEnter(e.currentTarget.value, e);
  };

  return (
    <div className={cn("relative mb-5", className)}>
      <textarea
        {...rest}
        {...agentAttrs(onChange)}
        {...invalidAttrsOf(rest["aria-describedby"], messageId, invalidMessage)}
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange?.(e.target.value, e);
        }}
        onKeyDown={afterOwn(rest.onKeyDown, handleKeyDown)}
        onBlur={afterOwn(rest.onBlur, onBlur)}
        className={cn(
          cn(
            textareaBase,
            "resize-none text-foreground outline-hidden duration-300 focus:border-primary focus:outline-hidden",
          ),
          styleTypeClassOf(inputStyleType),
          statusClass,
          inputClassName,
        )}
      />
      <InvalidMessage id={messageId} message={invalidMessage} />
    </div>
  );
};

export type PasswordProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "type" | "onChange"> & {
  inputStyleType?: InputStyleType;
  value: string;
  nullable?: boolean;
  icon?: React.ReactNode;
  iconClassName?: string;
  inputClassName?: string;
  inputWrapperClassName?: string;
  onPressEnter?: (value: any, event: KeyboardEvent<HTMLInputElement>) => void;
  onPressEscape?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onChange?: (value: string, e?: ChangeEvent<HTMLInputElement>) => void;
  validate: (value: string) => boolean | string;
};
const DefaultPassword = ({
  className,
  nullable,
  value,
  inputStyleType,
  icon,
  iconClassName,
  inputClassName,
  inputWrapperClassName,
  onPressEnter,
  onPressEscape,
  onChange,
  validate,
  ...rest
}: PasswordProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  const { l } = usePage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const inputBase = (useUiRecipe("input") ?? inputRecipe)();
  const { messageId, statusClass, onBlur, ...inputStatus } = useInputStatus({
    filled: !!value.length,
    nullable,
    result: validate(value),
  });
  const invalidMessage = inputStatus.invalidMessage ?? "";
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (onPressEnter && isEnterPress(e)) onPressEnter(e.currentTarget.value, e);
    if (onPressEscape && isEscapePress(e)) onPressEscape(e);
  };

  return (
    <div className={cn("relative isolate pb-2", className)}>
      <div className={cn("relative flex items-center justify-between", inputWrapperClassName)}>
        <LeadingIcon icon={icon} className={iconClassName} />
        <input
          {...rest}
          {...agentAttrs(onChange)}
          {...invalidAttrsOf(rest["aria-describedby"], messageId, invalidMessage)}
          type={showPassword ? "text" : "password"}
          ref={inputRef}
          value={value}
          onBlur={afterOwn(rest.onBlur, onBlur)}
          onKeyDown={afterOwn(rest.onKeyDown, handleKeyDown)}
          onChange={(e) => {
            onChange?.(e.target.value, e);
          }}
          className={cn(
            inputBase,
            "text-foreground duration-300 focus:border-primary focus:outline-hidden",
            icon && "ps-12",
            styleTypeClassOf(inputStyleType),
            statusClass,
            inputClassName,
          )}
        />
        <div className="absolute inset-e-2 top-1/2 flex -translate-y-1/2 items-center justify-center">
          <button
            type="button"
            aria-label={l("base.showPassword")}
            aria-pressed={showPassword}
            onClick={() => {
              setShowPassword(!showPassword);
            }}
          >
            {showPassword ? <AiOutlineEye /> : <AiOutlineEyeInvisible />}
          </button>
        </div>
      </div>
      <div
        id={messageId}
        aria-live="polite"
        data-validate={!!invalidMessage.length}
        className="h-2 text-xs text-destructive duration-300 data-[validate=false]:opacity-0 data-[validate=true]:opacity-100"
      >
        {invalidMessage}
      </div>
    </div>
  );
};

export type EmailProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "type" | "onChange"> & {
  inputStyleType?: InputStyleType;
  value: string;
  nullable?: boolean;
  icon?: React.ReactNode;
  iconClassName?: string;
  inputClassName?: string;
  inputWrapperClassName?: string;
  onPressEscape?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onPressEnter?: (value: any, event: KeyboardEvent<HTMLInputElement>) => void;
  onChange?: (value: string, e?: ChangeEvent<HTMLInputElement>) => void;
  validate: (value: string) => boolean | string;
};
const DefaultEmail = ({
  inputStyleType = "bordered",
  className,
  nullable,
  value,
  onPressEnter,
  onPressEscape,
  onChange,
  validate,
  icon,
  iconClassName,
  inputClassName,
  inputWrapperClassName,
  ...rest
}: EmailProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  const { l } = usePage();
  const inputRef = useRef<HTMLInputElement>(null);
  const isValidEmail = isEmail(value);
  const inputBase = (useUiRecipe("input") ?? inputRecipe)();
  const { messageId, statusClass, invalidMessage, onBlur } = useInputStatus({
    filled: !!value.length,
    nullable,
    result: isValidEmail ? validate(value) : l("base.emailInvalidError"),
  });
  const inputType = cn(inputBase, styleTypeClassOf(inputStyleType));

  return (
    <div className={cn("relative isolate mb-5", className)}>
      <div className={cn("flex items-center", inputWrapperClassName)}>
        <LeadingIcon icon={icon} className={iconClassName} />
        <input
          {...rest}
          {...agentAttrs(onChange)}
          {...invalidAttrsOf(rest["aria-describedby"], messageId, invalidMessage)}
          type="email"
          value={value}
          ref={inputRef}
          onKeyDown={afterOwn(rest.onKeyDown, blurOnEscape(onPressEnter, onPressEscape))}
          onBlur={afterOwn(rest.onBlur, onBlur)}
          onChange={(e) => {
            onChange?.(e.target.value, e);
          }}
          className={cn(
            "text-foreground outline-hidden duration-300 focus:border-primary focus:outline-hidden",
            icon && "ps-12",
            inputType,
            statusClass,
            inputClassName,
          )}
        />
      </div>
      <InvalidMessage id={messageId} message={invalidMessage} />
    </div>
  );
};

const boundTo = (number: number, min?: string | number, max?: string | number) => {
  const [low, high] = [parseFloat(String(min)), parseFloat(String(max))];
  return number > high ? high : number < low ? low : number;
};

export type NumberProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "type" | "onChange"> & {
  value: number | null;
  nullable?: boolean;
  icon?: React.ReactNode;
  iconClassName?: string;
  inputClassName?: string;
  inputWrapperClassName?: string;
  onPressEnter?: (value: any, event: KeyboardEvent<HTMLInputElement>) => void;
  onPressEscape?: (e: KeyboardEvent<HTMLInputElement>) => void;
  validate?: (value: number | null) => boolean | string;
  onChange: (value: number | null, e?: ChangeEvent<HTMLInputElement>) => void;
  numberFormat?: boolean;
  format?: (value: number) => string;
  formatter?: (value: string) => string;
  parser?: (value: string) => string;
};
const DefaultNumber = ({
  className,
  nullable,
  value,
  icon,
  iconClassName,
  inputClassName,
  inputWrapperClassName,
  numberFormat,
  onPressEnter,
  onPressEscape,
  validate,
  onChange,
  formatter,
  parser,
  ...rest
}: NumberProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  const { l, lang } = usePage();
  const inputRef = useRef<HTMLInputElement>(null);
  const validateResult = validate ? validate(value) : undefined;
  const inputBase = (useUiRecipe("input") ?? inputRecipe)();
  const isConverted = !!formatter || !!parser;
  const plainOf = (text: string) => (parser ? parser(text) : formatter ? stripFormat(text) : text);
  const read = (text: string) =>
    readNumber(plainOf(text), isConverted ? ["."] : [decimalMarkOf(lang), decimalMarkOf(navigator.language)]);
  const textOf = (number: number | null) => {
    if (Number.isNaN(number)) return "";
    const text = number?.toString() ?? "";
    if (formatter) return formatter(text);
    return parser || !text.includes(".") ? text : text.replace(".", decimalMarkOf(lang));
  };

  const { messageId, firstFocus, onBlur } = useInputStatus({ filled: !!value, nullable, result: validateResult });
  const { typed, keep, settle } = useTypedText(value, read);
  const [isLeft, setIsLeft] = useState(false);
  const isUnread = isLeft && typed !== null && Number.isNaN(read(typed));

  const status: "error" | "warning" | "success" | "" =
    validate !== undefined
      ? validateResult === true
        ? "success"
        : "error"
      : !nullable && value === null
        ? "warning"
        : "";
  const invalidMessage = isUnread ? l("base.invalidValueError") : invalidMessageOf(value === null, validateResult, l);
  const statusClass = statusClassOf(isUnread ? "error" : validate !== undefined ? status : "", firstFocus);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isEnterPress(e) && !isEscapePress(e)) return;
    const text = e.currentTarget.value;
    const number = text === textOf(value) ? value : read(text);
    const bounded = isNumber(number) ? boundTo(number, rest.min, rest.max) : null;
    if (bounded !== null && bounded !== number) onChange(bounded);
    if (e.key === "Escape") {
      e.currentTarget.blur();
      onPressEscape?.(e);
    } else if (bounded === null) setIsLeft(true);
    else {
      settle();
      onPressEnter?.(bounded, e);
    }
  };
  const settleTyped = () => {
    if (typed !== null && Number.isNaN(read(typed))) setIsLeft(true);
    else settle();
  };

  return (
    <div className={cn("relative isolate", className)}>
      <div className={cn("flex items-center", inputWrapperClassName)}>
        <LeadingIcon icon={icon} className={iconClassName} />
        <input
          {...rest}
          {...agentAttrs(onChange)}
          {...invalidAttrsOf(rest["aria-describedby"], messageId, invalidMessage)}
          inputMode={rest.inputMode ?? keypadOf(rest.min)}
          ref={inputRef}
          value={typed ?? textOf(value)}
          onKeyDown={afterOwn(rest.onKeyDown, handleKeyDown)}
          onBlur={afterOwn(rest.onBlur, () => {
            onBlur();
            settleTyped();
          })}
          onChange={(e) => {
            const text = e.target.value;
            const number = read(text);
            //? A text written over a composition ends it, and the input method then types the same part again.
            const isKept = !formatter || (e.nativeEvent as InputEvent).isComposing;
            setIsLeft(false);
            keep(isKept ? text : isNumber(number) ? formatter(plainOf(text)) : plainOf(text));
            onChange(number, e);
          }}
          className={cn(
            inputBase,
            "text-foreground duration-300 focus:border-primary focus:outline-hidden",
            icon && "ps-12",
            statusClass,
            inputClassName,
          )}
        />
      </div>

      <InvalidMessage id={messageId} message={invalidMessage} />
    </div>
  );
};

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  className?: string;
  checked: boolean;
  onChange: (checked: boolean, e: ChangeEvent<HTMLInputElement>) => void;
};

const DefaultCheckbox = ({ checked, onChange, className, ...rest }: CheckboxProps) => {
  useFieldTool(onChange, { disabled: rest.disabled });
  return (
    <input
      {...rest}
      {...agentAttrs(onChange)}
      type="checkbox"
      checked={checked}
      // Native with `accent-color`: the browser keeps the focus ring, keyboard toggle and indeterminate state.
      className={cn("size-5 accent-primary", className)}
      onChange={(e) => {
        onChange(e.target.checked, e);
      }}
    />
  );
};
const InputBase = /* @__PURE__ */ createOverridableControl("Input", DefaultInput);

export const Input = Object.assign(InputBase, {
  TextArea: createOverridableControl("InputTextArea", DefaultTextArea),
  Password: createOverridableControl("InputPassword", DefaultPassword),
  Email: createOverridableControl("InputEmail", DefaultEmail),
  Number: createOverridableControl("InputNumber", DefaultNumber),
  Checkbox: createOverridableControl("InputCheckbox", DefaultCheckbox),
});
