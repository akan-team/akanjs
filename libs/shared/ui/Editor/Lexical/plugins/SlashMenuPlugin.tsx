"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { LexicalTypeaheadMenuPlugin, useBasicTypeaheadTriggerMatch } from "@lexical/react/LexicalTypeaheadMenuPlugin";
import { usePage } from "@libs/shared/client";
import { COMMAND_PRIORITY_CRITICAL, type TextNode } from "lexical";
import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import type { EditorFeatureKey } from "../feature";
import type { MentionSource } from "../mention.type";
import { type EditorSlashGroup, editorSlashGroups, type EditorSlashOption } from "../plugin";
import { typeaheadAnchorClassName, TypeaheadPopover } from "../TypeaheadPopover";
import { useLocalOnlyTrigger } from "../typeaheadTrigger";
import { useEditorUpload } from "../UploadContext";
import type { SlashOption } from "./slashMenuPlugin.option";
import { buildOptions, matchesQuery } from "./slashMenuPlugin.util";

const groupLabels = {
  text: "shared.editor-groupText",
  list: "shared.editor-groupList",
  media: "shared.editor-groupMedia",
  structure: "shared.editor-groupStructure",
  reference: "shared.editor-groupReference",
} as const satisfies { [group in EditorSlashGroup]: string };

/**
 * Slash-command block picker. Typing `/` opens a grouped, searchable menu;
 * ↑/↓/Enter select, Esc closes (all handled by `LexicalTypeaheadMenuPlugin`).
 * Selecting an option removes the `/query` text and runs the block conversion
 * or media insertion.
 */
interface SlashMenuPluginProps {
  features: ReadonlySet<EditorFeatureKey>;
  extraOptions?: readonly EditorSlashOption[];
  mentionSources?: readonly MentionSource[];
}

export const SlashMenuPlugin = ({ features, extraOptions = [], mentionSources = [] }: SlashMenuPluginProps) => {
  const [editor] = useLexicalComposerContext();
  const upload = useEditorUpload();
  const { l, lang } = usePage();
  const [query, setQuery] = useState<string | null>(null);
  const allOptions = useMemo(
    () => buildOptions({ l, upload, features, extraOptions, mentionSources }),
    [lang, upload, features, extraOptions, mentionSources],
  );

  // `/` opens the menu at a word boundary; query is a single token (no spaces),
  // matching the Lexical playground convention so the menu closes on space.
  const triggerFn = useLocalOnlyTrigger(useBasicTypeaheadTriggerMatch("/", { minLength: 0 }));

  const options = useMemo(() => {
    if (!query) return allOptions;
    return allOptions.filter((option) => matchesQuery(option, query));
  }, [allOptions, query]);

  const onSelectOption = useCallback(
    (selected: SlashOption, nodeToRemove: TextNode | null, closeMenu: () => void) => {
      // Drop the "/query" trigger text, then run the block change (each helper
      // opens its own update / dispatches its own command).
      editor.update(() => nodeToRemove?.remove());
      selected.run(editor);
      closeMenu();
    },
    [editor],
  );

  return (
    <LexicalTypeaheadMenuPlugin<SlashOption>
      options={options}
      onQueryChange={setQuery}
      onSelectOption={onSelectOption}
      triggerFn={triggerFn}
      anchorClassName={typeaheadAnchorClassName}
      // Ahead of a chat composer's ↩-to-send (HIGH), so ↩ picks the highlighted row instead of sending.
      commandPriority={COMMAND_PRIORITY_CRITICAL}
      menuRenderFn={(anchorRef, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) => {
        if (anchorRef.current === null || options.length === 0) return null;
        return createPortal(
          <SlashMenuList
            options={options}
            selectedIndex={selectedIndex}
            onSelect={selectOptionAndCleanUp}
            onHighlight={setHighlightedIndex}
          />,
          anchorRef.current,
        );
      }}
    />
  );
};

interface SlashMenuListProps {
  options: SlashOption[];
  selectedIndex: number | null;
  onSelect: (option: SlashOption) => void;
  onHighlight: (index: number) => void;
}

/** Renders the filtered options grouped under section headings, tracking the flat index. */
export const SlashMenuList = ({ options, selectedIndex, onSelect, onHighlight }: SlashMenuListProps) => {
  const { l } = usePage();
  // Preserve the plugin's flat index while presenting grouped sections.
  const grouped = editorSlashGroups
    .map((group) => ({
      group,
      items: options.map((option, index) => ({ option, index })).filter(({ option }) => option.group === group),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <TypeaheadPopover className="w-72">
      {grouped.map((section) => (
        <div key={section.group}>
          <div
            data-editor-menu-group=""
            className="px-2 py-1 text-xs font-medium tracking-wide text-foreground/40 uppercase"
          >
            {l(groupLabels[section.group])}
          </div>
          {section.items.map(({ option, index }) => (
            <button
              key={option.key}
              type="button"
              ref={(el) => option.setRefElement(el)}
              data-editor-menu-row=""
              data-active={index === selectedIndex ? "" : undefined}
              className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left transition-colors ${
                index === selectedIndex ? "bg-muted" : "hover:bg-muted/60"
              }`}
              // Keep editor selection intact while clicking the menu.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => onHighlight(index)}
              onClick={() => onSelect(option)}
            >
              {option.glyph ? (
                <span
                  data-editor-menu-icon=""
                  className="grid size-8 shrink-0 place-items-center rounded-md border border-foreground/10 bg-background text-base text-foreground/70"
                >
                  {option.glyph}
                </span>
              ) : null}
              <span data-editor-menu-text="" className="flex min-w-0 flex-col items-start">
                <span data-editor-menu-label="" className="text-sm font-medium">
                  {option.label}
                </span>
                <span data-editor-menu-desc="" className="text-xs text-foreground/50">
                  {option.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      ))}
    </TypeaheadPopover>
  );
};
