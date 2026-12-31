"use client";
import { cn, usePage } from "akanjs/client";
import { lazy } from "akanjs/webkit";
import { type KeyboardEvent, type RefObject, useEffect, useRef } from "react";
import { AiOutlineAudio, AiOutlineAudioMuted } from "react-icons/ai";
import type { AgentSession, MessageAttachment, MessageReference } from "use-agentic";
import { Button } from "../Button";
import { inputRecipe } from "../recipe";
import { createOverridable, useUiRecipe } from "../UiOverride";
import { Attach, Chips } from "./Attach";
import { Attachment } from "./attachment";
import { ReferenceChips } from "./Refer";

/** Every offset is into the draft string, tokens included. */
export interface ComposerHandle {
  focus: () => void;
  caret: () => number | null;
  setCaret: (at: number) => void;
}

export interface ComposerProps {
  className?: string;
  session: AgentSession;
  draft: string;
  attached: readonly MessageAttachment[];
  /** What the draft's `@[…](mention:…)` tokens point at; the text carries them, chips only show them. */
  references?: readonly MessageReference[];
  /** Files still being read. `onSend` sends no message until they are. */
  pending?: number;
  /** Absent when the screen cannot listen. */
  mic?: { listening: boolean; onToggle: () => void };
  onDraft: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFiles: (files: File[]) => void;
  onRemoveFile: (idx: number) => void;
  /** Gives up a file still being read, by its place among the `pending` ones. */
  onRemovePending?: (idx: number) => void;
  /** Keyed on `refName/refId#path`, not on a row index. */
  onRemoveReference?: (key: string) => void;
  onSend: () => void;
  onStop: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Draws each `@` pointer as its name; set only when the chat has `reference` sources. */
  mentions?: boolean;
  /** A `/` or `@` menu is up and `onKeyDown` picks from it: an override that takes Enter for a newline passes it on. */
  isMenuOpen?: boolean;
  /** Filled by whichever input is drawn. An override that draws its own textarea leaves it null and `inputRef` answers. */
  handleRef?: RefObject<ComposerHandle | null>;
}

// Its own chunk: the editor is the panel's one heavy dependency, and only mention sources need it.
const RichInput = /* @__PURE__ */ lazy(() => import("./RichInput"), {
  ssr: false,
  suspense: true,
  loading: () => <div className="flex-1" />,
});

const maxComposerHeight = 128;

//? The first panel opens before the editor's code is there, and the focus it gives the composer waits for that.
const useLateEditorFocus = (mentions: boolean, handleRef: ComposerProps["handleRef"]) => {
  const waitedAt = useRef<{ field: Element | null } | null>(null);
  useEffect(() => {
    if (!mentions || !handleRef || handleRef.current) return;
    const waiting: ComposerHandle = {
      focus: () => {
        waitedAt.current = { field: document.activeElement };
      },
      caret: () => null,
      setCaret: () => undefined,
    };
    handleRef.current = waiting;
    return () => {
      if (handleRef.current === waiting) handleRef.current = null;
    };
  }, [mentions, handleRef]);
  return () => {
    const waited = waitedAt.current;
    waitedAt.current = null;
    if (!waited) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused === waited.field) handleRef?.current?.focus();
  };
};

export const DefaultComposer = ({
  className,
  session,
  draft,
  attached,
  references = [],
  pending = 0,
  mic,
  onDraft,
  onKeyDown,
  onFiles,
  onRemoveFile,
  onRemovePending,
  onRemoveReference,
  onSend,
  onStop,
  inputRef,
  mentions = false,
  handleRef,
}: ComposerProps) => {
  const { l } = usePage();
  // An answer carries no file, so it waits for none.
  const isReading = pending > 0 && !session.pendingQuestion;
  const surface = useUiRecipe("input") ?? inputRecipe;
  // iOS zooms the page into any field under 16px on focus and never zooms back out.
  const field = surface({ kind: "area", size: "sm" }, "max-h-32 flex-1 resize-none py-1.5 pointer-coarse:text-base");
  const placeholder = session.pendingQuestion
    ? l("base.agentAnswer")
    : session.isRunning
      ? l("base.agentQueuePlaceholder")
      : l("base.agentPlaceholder");
  const onEditorReady = useLateEditorFocus(mentions, handleRef);
  useEffect(() => {
    if (!handleRef || mentions) return;
    handleRef.current = {
      focus: () => inputRef?.current?.focus(),
      caret: () => inputRef?.current?.selectionStart ?? null,
      setCaret: (at) => {
        inputRef?.current?.focus();
        inputRef?.current?.setSelectionRange(at, at);
      },
    };
    return () => {
      handleRef.current = null;
    };
  }, [handleRef, inputRef, mentions]);
  useEffect(() => {
    const area = inputRef?.current;
    if (!area) return;
    // Reset first: `scrollHeight` includes the box's current height, so without it the composer only ever grows.
    area.style.height = "auto";
    area.style.height = `${Math.min(area.scrollHeight, maxComposerHeight)}px`;
  }, [draft, inputRef]);
  return (
    <div className={cn("flex flex-col gap-2 border-t border-foreground/5 p-3", className)}>
      {references.length ? (
        <ReferenceChips
          onRemove={onRemoveReference}
          references={references}
          removeLabel={l("base.agentReferenceRemove")}
        />
      ) : null}
      {attached.length || pending ? (
        <Chips
          attachments={attached}
          onRemove={onRemoveFile}
          onRemovePending={onRemovePending}
          pending={pending}
          pendingLabel={l("base.agentAttachReading")}
          removeLabel={l("base.agentAttachRemove")}
        />
      ) : null}
      <div className="flex items-end gap-2">
        {mic ? (
          <Mic className="pb-2" label={l("base.agentListen")} listening={mic.listening} onToggle={mic.onToggle} />
        ) : null}
        <Attach className="pb-2" label={l("base.agentAttach")} onPick={onFiles} />
        {mentions ? (
          <RichInput
            className={field}
            draft={draft}
            handleRef={handleRef}
            onDraft={onDraft}
            onFiles={onFiles}
            onKeyDown={onKeyDown}
            onReady={onEditorReady}
            placeholder={placeholder}
          />
        ) : (
          <textarea
            className={field}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const pasted = Attachment.pastedIn(event.clipboardData);
              if (!pasted.length) return;
              event.preventDefault();
              onFiles(pasted);
            }}
            placeholder={placeholder}
            ref={inputRef}
            rows={1}
            value={draft}
          />
        )}
        {/* A parked question is not a turn to stop: the loop is waiting on the card, and the card has its own out. */}
        {session.isRunning && !session.pendingQuestion ? (
          <>
            {draft.trim() || attached.length ? (
              <Button disabled={!!pending} onClick={onSend} size="sm">
                {l("base.agentQueue")}
              </Button>
            ) : null}
            <Button onClick={onStop} size="sm" variant="outline">
              {l("base.stop")}
            </Button>
          </>
        ) : (
          <Button disabled={isReading || (!draft.trim() && !attached.length)} onClick={onSend} size="sm">
            {l("base.send")}
          </Button>
        )}
      </div>
    </div>
  );
};

export const Composer = /* @__PURE__ */ createOverridable("AgentComposer", DefaultComposer);

interface MicProps {
  className?: string;
  listening: boolean;
  label: string;
  onToggle: () => void;
}

const Mic = ({ className, listening, label, onToggle }: MicProps) => (
  <button
    aria-label={label}
    aria-pressed={listening}
    className={cn(
      "shrink-0 hover:text-foreground",
      listening ? "animate-pulse text-primary" : "text-foreground/60",
      className,
    )}
    onClick={onToggle}
    title={label}
    type="button"
  >
    {listening ? <AiOutlineAudioMuted /> : <AiOutlineAudio />}
  </button>
);
