"use client";
import { clamp } from "akanjs/common";
import { useDebounce } from "akanjs/webkit";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { isEnterPress, isEscapePress } from "./enterPress";
import { useOverlayLayerProps, useOverlayPortal } from "./overlayLayer";
import { useOverlayPosition } from "./overlayPosition";
import type { LabelOption } from "./Select";

interface SelectKeyState {
  disabled?: boolean;
  searchable?: boolean;
  isOpen: boolean;
  activeIdx: number;
  rowCount: number;
  setIsOpen: (isOpen: boolean) => void;
  setActiveIdx: (idx: number) => void;
  close: () => void;
  commit: (idx: number) => void;
}

const handleSelectKey = (
  e: KeyboardEvent<HTMLDivElement>,
  { disabled, searchable, isOpen, activeIdx, rowCount, setIsOpen, setActiveIdx, close, commit }: SelectKeyState,
) => {
  if (disabled || e.nativeEvent.isComposing) return;
  if (e.key === "Tab") {
    if (isOpen) close();
    return;
  }
  if (isEscapePress(e)) {
    if (!isOpen) return;
    e.preventDefault();
    close();
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!isOpen) {
      setIsOpen(true);
      setActiveIdx(e.key === "ArrowUp" ? rowCount - 1 : 0);
    } else if (rowCount) setActiveIdx(clamp(activeIdx + (e.key === "ArrowDown" ? 1 : -1), 0, rowCount - 1));
    return;
  }
  if (e.key === "Home" || e.key === "End") {
    if (!isOpen || !rowCount) return;
    e.preventDefault();
    setActiveIdx(e.key === "Home" ? 0 : rowCount - 1);
    return;
  }
  // Space commits only where it is not text: a searchable field has to be able to type one.
  if (!isEnterPress(e) && !(e.key === " " && !searchable)) return;
  e.preventDefault();
  if (!isOpen) {
    setIsOpen(true);
    setActiveIdx(0);
  } else commit(activeIdx);
};

const useSelectSearch = <T>(labeledOptions: LabelOption<T>[], onSearch?: (text: string) => void) => {
  const [searchText, setSearchText] = useState("");
  const searchOptions = useMemo(() => {
    if (onSearch || !searchText) return labeledOptions;
    const text = searchText.toLowerCase();
    return labeledOptions.filter((option) => option.label.toString().toLowerCase().includes(text));
  }, [labeledOptions, searchText, !!onSearch]);
  const debouncedOnSearch = useDebounce((text: string) => {
    if (text) onSearch?.(text);
  }, 300);
  const resetSearch = () => {
    setSearchText("");
  };
  const onSearchText = (text: string) => {
    setSearchText(text);
    debouncedOnSearch(text);
  };
  return { searchText, searchOptions, resetSearch, onSearchText };
};

interface UseSelectOptions<T> {
  labeledOptions: LabelOption<T>[];
  value: T | T[];
  nullable?: boolean;
  disabled?: boolean;
  multiple?: boolean;
  searchable?: boolean;
  onOpen?: () => void;
  onChange: unknown;
  onSearch?: (text: string) => void;
}

export const useSelect = <T>({
  labeledOptions,
  value,
  nullable,
  disabled,
  multiple,
  searchable,
  onOpen,
  onChange,
  onSearch,
}: UseSelectOptions<T>) => {
  const [isOpen, setIsOpen] = useState(false);
  const { searchText, searchOptions, resetSearch, onSearchText } = useSelectSearch(labeledOptions, onSearch);
  const portal = useOverlayPortal();
  const [activeIdx, setActiveIdx] = useState(-1);
  const listId = useId();
  const dropdownRef = useRef<HTMLDivElement>(null);
  // The field, not the wrapper: a panel placed above must clear the control, not its label.
  const fieldRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const overlayLayerProps = useOverlayLayerProps();
  const position = useOverlayPosition({
    opened: isOpen,
    triggerRef: fieldRef,
    panelRef: optionsRef,
    align: "start",
  });

  // Off the prop, not mirrored in state: a parent that refuses a change must keep its own value on screen.
  const selectedValues: T[] = multiple ? ((value as T[]) ?? []) : [value as T];
  const hasSelection = multiple ? selectedValues.length > 0 : value !== null && value !== undefined;
  // `null` is the clear row, walked by the keyboard like any option.
  const rows: (LabelOption<T> | null)[] = useMemo(
    () => (nullable ? [null, ...searchOptions] : searchOptions),
    [nullable, searchOptions],
  );
  //? By value: options written inline are a new array on every render of the parent.
  const rowValues = useMemo(() => JSON.stringify(rows.map((row) => row && row.value)), [rows]);

  const close = () => {
    setIsOpen(false);
    setActiveIdx(-1);
    resetSearch();
  };

  const focusField = () => {
    (fieldRef.current?.querySelector("input") ?? fieldRef.current)?.focus();
  };

  const handleClickOutside = (event: Event) => {
    const target = event.target as Node;
    // The options portal out of this subtree.
    if (optionsRef.current?.contains(target)) return;
    if (dropdownRef.current && !dropdownRef.current.contains(target)) close();
  };
  const onSelect = (v: T) => {
    if (multiple) {
      const next = selectedValues.includes(v) ? selectedValues.filter((rev) => rev !== v) : [...selectedValues, v];
      (onChange as (value: T[], prev: T[]) => void)(next, selectedValues);
      resetSearch();
    } else {
      (onChange as (value: T, prev: T) => void)(v, selectedValues[0]);
      close();
    }
  };
  const onClear = () => {
    if (multiple) (onChange as (value: T[], prev: T[]) => void)([], selectedValues);
    else (onChange as (value: T | null, prev: T | null) => void)(null, selectedValues[0]);
    close();
  };
  const commit = (idx: number) => {
    const row = rows[idx];
    if (row === undefined) close();
    else if (row === null) onClear();
    else onSelect(row.value);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // A chip's remove button sits in the box: the key that presses it must not open the list instead.
    if ((e.key === "Enter" || e.key === " ") && (e.target as Element).closest("button")) return;
    handleSelectKey(e, {
      disabled,
      searchable,
      isOpen,
      activeIdx,
      rowCount: rows.length,
      setIsOpen,
      setActiveIdx,
      close,
      commit,
    });
  };

  useEffect(() => {
    if (isOpen) document.addEventListener("mousedown", handleClickOutside);
    else document.removeEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) onOpen?.();
  }, [isOpen]);

  useEffect(() => {
    setActiveIdx(-1);
  }, [rowValues]);

  useEffect(() => {
    if (!isOpen || activeIdx < 0) return;
    optionsRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, isOpen]);

  return {
    isOpen,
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
  };
};
