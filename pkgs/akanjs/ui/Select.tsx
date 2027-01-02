"use client";
import { type Cls, type EnumInstance, isEnum } from "akanjs/base";
import { cn, usePage } from "akanjs/client";
import { useFieldTool } from "akanjs/store";
import { type ComponentType, createElement, type ReactNode, useId, useMemo } from "react";
import { agentAttrs } from "./agentAttrs";
import { type ControlNameProps, useControlName } from "./controlName";
import { Label } from "./Field/Label";
import { SelectControl } from "./SelectControl";
import { SelectListbox } from "./SelectListbox";
import { useUiOverride } from "./UiOverride";
import { useSelect } from "./useSelect";

export interface LabelOption<T> {
  label: string | boolean | number;
  value: T;
}
type Options<T> = T[] | LabelOption<T>[] | EnumInstance<string, T> | EnumInstance<string, NonNullable<T>>;
//? `never` once `T` is known. While TypeScript infers it, the function a `useState` setter also takes goes here, not
//? into `T`. In a component that is generic itself `T` is never known, and `NoInfer<T>` lets it be handed on as one.
type Updater<T> = ((prev: T) => T) & NoInfer<T> & (T extends unknown ? never : unknown);

export interface SelectProps<
  T extends string | number | boolean | null | undefined,
  Multiple extends boolean = false,
  Searchable extends boolean = false,
  Option extends Options<T> = Options<T>,
> extends ControlNameProps {
  label?: ReactNode;
  desc?: ReactNode;
  labelClassName?: string;
  className?: string;
  value: Multiple extends true ? T[] : T;
  options: Searchable extends true ? (T extends string ? Option : LabelOption<T>[]) : Option;
  multiple?: Multiple;
  searchable?: Searchable;
  placeholder?: string;
  selectClassName?: string;
  selectorClassName?: string;
  selectedClassName?: string;
  /** Offers a clear row and a clear button. */
  nullable?: boolean;
  disabled?: boolean;
  /** Shows a spinner in place of the empty placeholder. */
  loading?: boolean;
  onOpen?: () => void;
  onChange: Multiple extends true ? (value: T[], prev: T[]) => void : (value: T | Updater<T>, prev: T) => void;
  /** Replaces local filtering; debounced 300ms and never called with empty text. */
  onSearch?: (text: string) => void;
  empty?: ReactNode;
  renderOption?: (value: T) => ReactNode;
  renderSelected?: (value: T) => ReactNode;
}

const labelOptionsOf = <T,>(options: Options<T>, l: ReturnType<typeof usePage>["l"]): LabelOption<T>[] => {
  if (isEnum(options as Cls)) {
    const { refName, values } = options as EnumInstance<string, T>;
    return values.map((v) => {
      if (typeof v === "object") return { label: JSON.stringify(v), value: v };
      const key = `${refName}.${String(v)}`;
      const label = l._(key);
      // A value its dictionary does not name comes back as the dotted key, which reads worse than the value.
      return { label: label === key ? String(v) : label, value: v };
    });
  }
  const list = options as (T | LabelOption<T>)[];
  const first = list[0];
  // Keyed, not truthy: a `{ label: "-", value: null }` row is still a pair, and T is never an object.
  const isLabeled = typeof first === "object" && first !== null && "label" in first && "value" in first;
  return isLabeled
    ? (list as LabelOption<T>[])
    : (list as T[]).map((v) => ({ label: v as string | boolean | number, value: v }));
};

const DefaultSelect = <
  T extends string | number | boolean | null | undefined,
  Multiple extends boolean = false,
  Searchable extends boolean = false,
  Option extends Options<T> = Options<T>,
>({
  label,
  desc,
  labelClassName,
  className,
  value,
  options,
  nullable,
  disabled,
  loading,
  multiple,
  searchable,
  placeholder,
  selectClassName,
  selectorClassName,
  selectedClassName,
  onOpen,
  onChange,
  onSearch,
  empty,
  renderOption,
  renderSelected,
  ...own
}: SelectProps<T, Multiple, Searchable, Option>) => {
  const labelId = useId();
  const isOwnLabel = !!label && !own["aria-label"] && !own["aria-labelledby"];
  const naming = isOwnLabel ? { ...own, "aria-labelledby": labelId } : own;
  useFieldTool(onChange, { disabled });
  const { l, lang } = usePage();
  const labeledOptions = useMemo(() => labelOptionsOf(options as Options<T>, l), [options, lang]);
  const {
    isOpen,
    isDrawn,
    setIsOpen,
    searchText,
    searchOptions,
    onSearchText,
    portal,
    activeIdx,
    listId,
    dropdownRef,
    fieldRef,
    optionsRef,
    overlayLayerProps,
    position,
    selectedValues,
    hasSelection,
    rows,
    close,
    focusField,
    onSelect,
    onClear,
    commit,
    onKeyDown,
  } = useSelect<T>({
    labeledOptions,
    value,
    nullable,
    disabled,
    multiple,
    searchable,
    onOpen,
    onChange,
    onSearch,
  });

  return (
    <div {...agentAttrs(onChange)} className={cn("relative min-w-[150px]", className)} ref={dropdownRef}>
      {label ? <Label id={labelId} className={labelClassName} label={label} desc={desc} nullable={nullable} /> : null}
      <SelectControl<T>
        naming={naming}
        isEmpty={!searchOptions.length && !loading}
        fieldRef={fieldRef}
        listId={listId}
        isOpen={isOpen}
        activeIdx={activeIdx}
        disabled={disabled}
        searchable={searchable}
        multiple={multiple}
        nullable={nullable}
        placeholder={placeholder}
        selectClassName={selectClassName}
        searchText={searchText}
        selectedValues={selectedValues}
        hasSelection={hasSelection}
        labeledOptions={labeledOptions}
        renderSelected={renderSelected}
        setIsOpen={setIsOpen}
        close={close}
        focusField={focusField}
        onKeyDown={onKeyDown}
        onSearchText={onSearchText}
        onSelect={onSelect}
        onClear={onClear}
      />
      <SelectListbox<T>
        naming={naming}
        portal={portal}
        optionsRef={optionsRef}
        listId={listId}
        isOpen={isOpen}
        isDrawn={isDrawn}
        multiple={multiple}
        overlayLayerProps={overlayLayerProps}
        position={position}
        selectorClassName={selectorClassName}
        selectedClassName={selectedClassName}
        placeholder={placeholder}
        rows={rows}
        selectedValues={selectedValues}
        hasSelection={hasSelection}
        activeIdx={activeIdx}
        hasOptions={!!searchOptions.length}
        loading={loading}
        empty={empty}
        renderOption={renderOption}
        commit={commit}
        focusField={focusField}
      />
    </div>
  );
};

// Written out rather than `createOverridable`, so `<Select<MyEnum, true> …/>` still infers.
export const Select = <
  T extends string | number | boolean | null | undefined,
  Multiple extends boolean = false,
  Searchable extends boolean = false,
  Option extends Options<T> = Options<T>,
>(
  props: SelectProps<T, Multiple, Searchable, Option>,
) => {
  const Override = useUiOverride("Select");
  const Impl = (Override ?? DefaultSelect) as unknown as ComponentType<SelectProps<T, Multiple, Searchable, Option>>;
  // A label the select draws itself outranks the field's around it.
  const naming = useControlName(props);
  return createElement(Impl, props.label ? props : { ...props, ...naming });
};
