"use client";
import { cn, usePage } from "akanjs/client";
import { useFieldTool } from "akanjs/store";
import { Fragment, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AiOutlinePlus } from "react-icons/ai";
import { BiTrash, BiX } from "react-icons/bi";
import { MdDragIndicator } from "react-icons/md";
import { agentAttrs } from "../agentAttrs";
import { badgeRecipe } from "../Badge";
import { buttonRecipe } from "../Button";
import { FieldPart } from "../controlName";
import { DraggableList } from "../DraggableList";
import { isEscapePress } from "../enterPress";
import { Input } from "../Input";
import { useUiRecipe } from "../UiOverride";
import { type FieldNameProps, FieldShell } from "./FieldShell";
import { lengthValidator } from "./Text";

const itemName = (name: string | undefined, idx: number) => (name ? `${name} ${idx + 1}` : String(idx + 1));

/** A key press on the last row's remove button takes the button away; on any other row the next one moves under it. */
const isLastRowKeyPress = (event: MouseEvent, idx: number, count: number) => event.detail === 0 && idx === count - 1;

export interface ListProps<Item> extends FieldNameProps {
  className?: string;
  labelClassName?: string;
  label?: string;
  desc?: string;
  nullable?: boolean;
  value: Item[] | null;
  onChange: (value: Item[]) => void;
  onAdd: () => void;
  renderItem: (item: Item, idx: number) => ReactNode;
}
export const List = <Item,>({
  className,
  labelClassName,
  label,
  desc,
  value,
  onChange,
  onAdd,
  nullable,
  renderItem,
  "aria-label": ariaLabel,
}: ListProps<Item>) => {
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const { l } = usePage();
  const addRef = useRef<HTMLButtonElement>(null);
  const name = ariaLabel ?? label;
  useFieldTool(onChange);
  const items = value ?? [];
  return (
    <FieldShell
      group
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={cn("w-full", className)}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <div className="mb-2 flex w-full flex-col gap-2 rounded-box border border-border p-2">
        {items.map((item, idx) => (
          // `Fragment` so the key sits on the list child; index-keyed since embedded scalars have no id.
          <Fragment key={idx}>
            <div className="flex h-full w-full items-center justify-between gap-2">
              <FieldPart word={String(idx + 1)}>{renderItem(item, idx)}</FieldPart>
              <div className="flex gap-2 border-l border-border pl-2">
                <button
                  type="button"
                  aria-label={l("base.removeItem", { name: itemName(name, idx) })}
                  className={recipe(
                    { variant: "outline", size: "icon" },
                    "size-6 border-destructive p-0 text-destructive hover:bg-destructive hover:text-destructive-foreground",
                  )}
                  onClick={(e) => {
                    onChange(items.filter((_, i) => i !== idx));
                    if (isLastRowKeyPress(e, idx, items.length)) addRef.current?.focus();
                  }}
                >
                  <BiTrash />
                </button>
              </div>
            </div>
            {idx < items.length - 1 ? <div className="h-[0.5px] w-full bg-muted px-2" /> : null}
          </Fragment>
        ))}
        <button
          ref={addRef}
          type="button"
          aria-label={name ? l("base.addModel", { model: name }) : l("base.add")}
          className={recipe({ variant: "outline" })}
          onClick={() => {
            onAdd();
          }}
        >
          +
        </button>
      </div>
    </FieldShell>
  );
};

export interface TextListProps extends FieldNameProps {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  value: string[] | null;
  onChange: (value: string[]) => void;
  inputClassName?: string;
  placeholder?: string;
  disabled?: boolean;
  transform?: (value: string) => string;
  validate?: (text: string) => boolean | string;
  minlength?: number;
  maxlength?: number;
  minTextlength?: number;
  maxTextlength?: number;
}
export const TextList = ({
  label,
  desc,
  labelClassName,
  className,
  value,
  onChange,
  placeholder,
  disabled,
  transform = (v) => v,
  minlength = 0,
  maxlength = 50,
  minTextlength = 2,
  maxTextlength = 200,
  validate,
  inputClassName,
  "aria-label": ariaLabel,
}: TextListProps) => {
  useFieldTool(onChange, { transform, disabled, sortable: true });
  const { l } = usePage();
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const texts = value ?? [];
  const addRef = useRef<HTMLButtonElement>(null);
  return (
    <FieldShell
      group
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={!minlength}
    >
      <div className="mb-5 h-full gap-2 rounded-box border border-border p-2">
        <DraggableList
          className="h-full gap-2"
          // Wrapped on purpose: passing the setter down would publish the field again from the inner list.
          onChange={(sorted: string[]) => {
            onChange(sorted);
          }}
          onRemove={(_, idx) => {
            onChange(texts.filter((_, i) => i !== idx));
          }}
        >
          {texts.map((text, idx) => (
            <DraggableList.Item key={idx} value={text}>
              <div className="flex w-full items-center">
                <DraggableList.Cursor>
                  <MdDragIndicator className="text-xl" />
                </DraggableList.Cursor>
                <div className="flex w-full items-center justify-center gap-5">
                  <FieldPart word={String(idx + 1)}>
                    <Input
                      value={text}
                      onChange={(text) => {
                        const newValue = [...texts];
                        newValue[idx] = transform(text);
                        onChange(newValue);
                      }}
                      validate={lengthValidator(l, minTextlength, maxTextlength, validate)}
                      className={cn("w-full", inputClassName)}
                      inputClassName="h-8 w-full"
                      placeholder={placeholder}
                      disabled={disabled}
                    />
                  </FieldPart>
                  <button
                    type="button"
                    aria-label={l("base.removeItem", { name: text || itemName(ariaLabel ?? label, idx) })}
                    className={recipe(
                      { variant: "outline", size: "icon" },
                      "size-6 border-destructive p-0 text-destructive hover:bg-destructive hover:text-destructive-foreground",
                    )}
                    onClick={(e) => {
                      onChange(texts.filter((_, i) => i !== idx));
                      if (isLastRowKeyPress(e, idx, texts.length)) addRef.current?.focus();
                    }}
                  >
                    <BiTrash />
                  </button>
                </div>
              </div>
            </DraggableList.Item>
          ))}
        </DraggableList>
        <div className="my-5 h-[0.5px] bg-foreground/20" />
        {texts.length < maxlength ? (
          <button
            ref={addRef}
            type="button"
            className={recipe({ variant: "outline" }, "w-full")}
            onClick={() => {
              onChange([...texts, ""]);
            }}
          >
            + {l("base.add")}
          </button>
        ) : null}
      </div>
    </FieldShell>
  );
};

export interface TagsProps extends TextListProps {
  secret?: boolean;
}
export const Tags = ({
  label,
  desc,
  labelClassName,
  className,
  value,
  onChange,
  placeholder,
  disabled,
  transform = (v) => v,
  minlength = 0,
  maxlength = 50,
  minTextlength = 2,
  maxTextlength = 10,
  validate,
  inputClassName,
  "aria-label": ariaLabel,
}: TagsProps) => {
  useFieldTool(onChange, { transform, disabled });
  const { l } = usePage();
  const badge = useUiRecipe("badge") ?? badgeRecipe;
  const tagList = value ?? [];
  const [inputVisible, setInputVisible] = useState(false);
  const [tag, setTag] = useState("");
  const addRef = useRef<HTMLButtonElement>(null);
  const returnsFocus = useRef(false);
  const closeInput = ({ isLeft = false } = {}) => {
    returnsFocus.current = !isLeft;
    setInputVisible(false);
    setTag("");
  };
  const addTag = (left?: { isLeft: boolean }) => {
    if (!tag.length) return;
    onChange([...tagList, tag]);
    closeInput(left);
  };
  // The input holding focus goes away with the tag it added, and the button that opened it is back. One that was left
  // has no focus to hand on: it is where the person took it.
  useEffect(() => {
    if (inputVisible || !returnsFocus.current) return;
    returnsFocus.current = false;
    addRef.current?.focus();
  }, [inputVisible]);

  return (
    <FieldShell
      group
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={!minlength}
    >
      <div className="flex w-full flex-wrap items-center gap-1 rounded-box border border-border p-2">
        {tagList.map((val, idx) => (
          <span className={badge({ variant: "outline" }, "items-center")} key={idx}>
            <div className="text-xs italic">#</div>
            {val}
            <button
              type="button"
              aria-label={l("base.removeItem", { name: val })}
              disabled={disabled}
              className="ml-1 cursor-pointer opacity-50 duration-200 hover:opacity-100"
              onClick={(e) => {
                onChange(tagList.filter((v, i) => i !== idx));
                if (isLastRowKeyPress(e, idx, tagList.length)) addRef.current?.focus();
              }}
            >
              <BiX />
            </button>
          </span>
        ))}
        {inputVisible ? (
          <Input
            autoFocus
            icon={<div className="text-xs italic">#</div>}
            className="h-6 w-24 items-center justify-start rounded-full border px-4"
            inputClassName="focus:border-0 border-0 bg-transparent text-xs h-full w-full"
            placeholder={placeholder}
            value={tag}
            onChange={(value) => {
              if (value.length > maxTextlength) return;
              setTag(transform(value));
            }}
            onBlur={() => {
              addTag({ isLeft: true });
            }}
            onPressEnter={() => {
              addTag();
            }}
            onKeyDown={(e) => {
              if (!isEscapePress(e)) return;
              // Left to the input, Escape blurs it, and leaving it adds the tag.
              e.preventDefault();
              closeInput();
            }}
            validate={lengthValidator(l, minTextlength, maxTextlength, validate)}
          />
        ) : !disabled ? (
          <button
            ref={addRef}
            type="button"
            className="flex items-center gap-2 rounded-full bg-success px-2 py-1 text-xs text-success-foreground duration-200 hover:cursor-pointer hover:opacity-80"
            onClick={() => {
              setInputVisible(true);
            }}
          >
            <AiOutlinePlus />
            {l.trans({ en: "New Tag", ko: "태그 추가" })}
          </button>
        ) : null}
      </div>
    </FieldShell>
  );
};
