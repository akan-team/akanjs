"use client";
import { clamp } from "akanjs/common";
import { useDebounce } from "akanjs/webkit";
import { type KeyboardEvent, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { isEnterPress, isEscapePress } from "./enterPress";
import { useOverlayLayerProps, useOverlayPortal } from "./overlayLayer";
import { useOverlayPosition } from "./overlayPosition";
import type { LabelOption } from "./Select";

interface SelectKeyState {
  disabled?: boolean;
  searchable?: boolean;
  isOpen: boolean;
  activeIdx: number;
  /** The active row is the match of what is typed, and no key has gone to it. */
  isSuggested: boolean;
  /** The row the keys begin at: the chosen one, else the first that is an option. */
  startIdx: number;
  hasChosen: boolean;
  multiple?: boolean;
  rowCount: number;
  setIsOpen: (isOpen: boolean) => void;
  setActiveIdx: (idx: number) => void;
  close: () => void;
  commit: (idx: number) => void;
  /** The row the letters typed so far name; `null` where `key` is none of them. */
  findTyped: (key: string) => number | null;
}

const handleSelectKey = (
  e: KeyboardEvent<HTMLDivElement>,
  {
    disabled,
    searchable,
    isOpen,
    activeIdx,
    isSuggested,
    startIdx,
    hasChosen,
    multiple,
    rowCount,
    setIsOpen,
    setActiveIdx,
    close,
    commit,
    findTyped,
  }: SelectKeyState,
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
      setActiveIdx(e.key === "ArrowUp" && !hasChosen ? rowCount - 1 : startIdx);
    } else if (activeIdx < 0) setActiveIdx(startIdx);
    //? Typed, arrow down, Enter has always taken the first match, and a second row there would be a wrong one unseen.
    else if (isSuggested) setActiveIdx(activeIdx);
    else if (rowCount) setActiveIdx(clamp(activeIdx + (e.key === "ArrowDown" ? 1 : -1), 0, rowCount - 1));
    return;
  }
  if (e.key === "Home" || e.key === "End") {
    if (!isOpen || !rowCount) return;
    e.preventDefault();
    setActiveIdx(e.key === "Home" ? 0 : rowCount - 1);
    return;
  }
  const typedIdx = searchable || e.ctrlKey || e.metaKey || e.altKey ? null : findTyped(e.key);
  if (typedIdx !== null) {
    e.preventDefault();
    if (typedIdx < 0) return;
    setIsOpen(true);
    setActiveIdx(typedIdx);
    return;
  }
  // Space commits only where it is not text: a searchable field has to be able to type one.
  if (!isEnterPress(e) && !(e.key === " " && !searchable)) return;
  e.preventDefault();
  if (!isOpen) {
    setIsOpen(true);
    //? A second Enter picks the active row, which of several chosen ones takes one away.
    setActiveIdx(multiple ? -1 : startIdx);
  } else commit(activeIdx);
};

const TYPED_PAUSE_MS = 700;
const CLOSE_MS = 200;

/** Letters typed one after another name an option by how it begins, and one letter again and again walks all it begins. */
const useTypedOption = <T>(rows: (LabelOption<T> | null)[], fromIdx: number) => {
  const typed = useRef({ text: "", at: 0 });
  return (key: string) => {
    const now = Date.now();
    const before = now - typed.current.at < TYPED_PAUSE_MS ? typed.current.text : "";
    if (key.length !== 1 || (key === " " && !before)) return null;
    const text = before + key.toLowerCase();
    typed.current = { text, at: now };
    const isRepeated = [...text].every((letter) => letter === text[0]);
    const prefix = isRepeated ? text.slice(0, 1) : text;
    const order = rows.map((_, step) => (Math.max(fromIdx, 0) + step + (isRepeated ? 1 : 0)) % rows.length);
    return order.find((idx) => rows[idx]?.label.toString().toLowerCase().startsWith(prefix)) ?? -1;
  };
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

interface SelectRowsOptions<T> {
  searchOptions: LabelOption<T>[];
  searchText: string;
  nullable?: boolean;
  selectedValues: T[];
  hasSelection: boolean;
}
const useSelectRows = <T>({
  searchOptions,
  searchText,
  nullable,
  selectedValues,
  hasSelection,
}: SelectRowsOptions<T>) => {
  // `null` is the clear row, walked by the keyboard like any option.
  const rows: (LabelOption<T> | null)[] = useMemo(
    () => (nullable ? [null, ...searchOptions] : searchOptions),
    [nullable, searchOptions],
  );
  //? By value: options written inline are a new array on every render of the parent.
  const rowValues = useMemo(() => JSON.stringify(rows.map((row) => row && row.value)), [rows]);
  const chosenIdx = rows.findIndex((row) => (row ? selectedValues.includes(row.value) : !hasSelection));
  //? By its label too where the app searches: until it answers, the rows are those of the search before.
  const typed = searchText.toLowerCase();
  const labels = typed ? rows.map((row) => row?.label.toString().toLowerCase()) : [];
  const namedIdx = labels.indexOf(typed);
  const foundIdx = namedIdx < 0 ? labels.findIndex((label) => label?.includes(typed)) : namedIdx;
  const hasChosen = chosenIdx >= 0 && !typed;
  const startIdx = hasChosen ? chosenIdx : rows.findIndex((row) => !!row);
  return { rows, rowValues, chosenIdx, foundIdx, hasChosen, startIdx };
};

/** A list holds its rows while it is open or closing. Kept while closed, they were eight elements an option in the page. */
const useDrawn = (isOpen: boolean) => {
  const [isDrawn, setIsDrawn] = useState(false);
  useEffect(() => {
    if (isOpen) setIsDrawn(true);
    if (isOpen || !isDrawn) return;
    const timer = setTimeout(() => {
      setIsDrawn(false);
    }, CLOSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);
  return isOpen || isDrawn;
};

/** Closes the list at a press outside of `insides`: the field, and the options, which portal out of it. */
const useOutsidePress = (isOpen: boolean, insides: RefObject<HTMLElement | null>[], close: () => void) => {
  useEffect(() => {
    if (!isOpen) return;
    const onPress = ({ target }: Event) => {
      if (!insides.some(({ current }) => current?.contains(target as Node))) close();
    };
    document.addEventListener("mousedown", onPress);
    return () => {
      document.removeEventListener("mousedown", onPress);
    };
  }, [isOpen]);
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
    opened: isOpen && !!portal,
    triggerRef: fieldRef,
    panelRef: optionsRef,
    align: "start",
  });

  // Off the prop, not mirrored in state: a parent that refuses a change must keep its own value on screen.
  const selectedValues: T[] = multiple ? ((value as T[]) ?? []) : [value as T];
  const hasSelection = multiple ? selectedValues.length > 0 : value !== null && value !== undefined;
  const { rows, rowValues, chosenIdx, foundIdx, hasChosen, startIdx } = useSelectRows({
    searchOptions,
    searchText,
    nullable,
    selectedValues,
    hasSelection,
  });
  const markedIdx = activeIdx < 0 ? foundIdx : activeIdx;
  const findTyped = useTypedOption(rows, markedIdx < 0 ? startIdx : markedIdx);
  const isDrawn = useDrawn(isOpen);

  const close = () => {
    setIsOpen(false);
    setActiveIdx(-1);
    resetSearch();
  };

  const focusField = () => {
    (fieldRef.current?.querySelector("input") ?? fieldRef.current)?.focus();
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
    if (row === undefined && searchText) return;
    const isChosen = !multiple && idx === chosenIdx;
    if (row === undefined || isChosen) close();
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
      activeIdx: markedIdx,
      isSuggested: activeIdx < 0,
      startIdx,
      hasChosen,
      multiple,
      rowCount: rows.length,
      setIsOpen,
      setActiveIdx,
      close,
      commit,
      findTyped,
    });
  };

  useOutsidePress(isOpen, [dropdownRef, optionsRef], close);

  useEffect(() => {
    if (isOpen) onOpen?.();
  }, [isOpen]);

  useEffect(() => {
    setActiveIdx(-1);
  }, [rowValues]);

  const shownIdx = markedIdx < 0 && !multiple ? startIdx : markedIdx;
  useEffect(() => {
    if (!isOpen || shownIdx < 0) return;
    optionsRef.current?.querySelector<HTMLElement>(`[data-idx="${shownIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [shownIdx, isOpen]);

  return {
    isOpen,
    isDrawn,
    setIsOpen,
    searchText,
    searchOptions,
    onSearchText,
    portal,
    activeIdx: markedIdx,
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
