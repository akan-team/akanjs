"use client";
import { cn } from "akanjs/client";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { BiChevronDown, BiX } from "react-icons/bi";
import { TiDelete } from "react-icons/ti";
import type { LabelOption } from "./Select";

interface SelectControlProps<T> {
  fieldRef: RefObject<HTMLDivElement | null>;
  listId: string;
  isOpen: boolean;
  activeIdx: number;
  disabled?: boolean;
  searchable?: boolean;
  multiple?: boolean;
  nullable?: boolean;
  placeholder?: string;
  selectClassName?: string;
  searchText: string;
  selectedValues: T[];
  hasSelection: boolean;
  labeledOptions: LabelOption<T>[];
  renderSelected?: (value: T) => ReactNode;
  setIsOpen: (isOpen: boolean) => void;
  close: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onSearchText: (text: string) => void;
  onSelect: (value: T) => void;
  onClear: () => void;
}

export const SelectControl = <T,>({
  fieldRef,
  listId,
  isOpen,
  activeIdx,
  disabled,
  searchable,
  multiple,
  nullable,
  placeholder,
  selectClassName,
  searchText,
  selectedValues,
  hasSelection,
  labeledOptions,
  renderSelected,
  setIsOpen,
  close,
  onKeyDown,
  onSearchText,
  onSelect,
  onClear,
}: SelectControlProps<T>) => {
  // Off the value: options can lag behind it or never carry it, and dropping the chip blanks the field.
  // Off the whole list, not the filtered one: typing a search must not blank out what is selected.
  const selectedLabel = (v: T) =>
    renderSelected ? renderSelected(v) : (labeledOptions.find((option) => option.value === v)?.label ?? String(v));

  return (
    <div
      ref={fieldRef}
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={isOpen}
      aria-controls={listId}
      aria-disabled={disabled}
      aria-activedescendant={isOpen && activeIdx >= 0 ? `${listId}-${activeIdx}` : undefined}
      tabIndex={disabled || searchable ? -1 : 0}
      data-open={isOpen}
      className={cn(
        "flex h-auto min-h-[40px] w-full cursor-pointer items-center rounded-field border border-input px-0 py-1 pr-5 pl-1 focus:outline-hidden",
        "bg-background focus-visible:border-primary data-[open=true]:border-primary",
        disabled && "pointer-events-none opacity-50",
        selectClassName,
        isOpen && "border-border",
      )}
      onKeyDown={onKeyDown}
      onClick={() => {
        if (disabled) return;
        if (isOpen) close();
        else setIsOpen(true);
      }}
    >
      <span className="flex w-full flex-wrap items-center gap-1">
        {multiple
          ? selectedValues.map((v, index) => (
              <div
                key={index}
                className="flex items-center gap-2 rounded-field bg-primary px-2 py-1 text-xs text-primary-foreground"
              >
                {selectedLabel(v)}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    onSelect(v);
                  }}
                  className="opacity-50 duration-300 hover:opacity-100"
                >
                  <BiX className="text-base" />
                </button>
              </div>
            ))
          : null}
        {!multiple && hasSelection ? <div className="px-2 py-1">{selectedLabel(selectedValues[0] as T)}</div> : null}
        {!hasSelection && !searchable && placeholder ? (
          <span className="px-2 py-1 text-muted-foreground">{placeholder}</span>
        ) : null}
        {searchable ? (
          <input
            type="text"
            aria-autocomplete="list"
            className="w-full flex-1 border-none bg-transparent shadow-none outline-none focus:border-none focus:shadow-none focus:outline-none"
            placeholder={hasSelection ? "" : placeholder}
            value={searchText}
            onChange={(e) => {
              if (!isOpen) setIsOpen(true);
              onSearchText(e.target.value);
            }}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setIsOpen(!isOpen);
            }}
          />
        ) : null}
      </span>
      {nullable && hasSelection ? (
        <TiDelete
          className="absolute right-8 z-2 h-full text-lg duration-300 hover:cursor-pointer hover:opacity-50"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onClear();
          }}
        />
      ) : null}
      <BiChevronDown
        className={cn("absolute top-1/2 right-2 -translate-y-1/2 text-lg duration-100", isOpen && "rotate-180")}
      />
    </div>
  );
};
