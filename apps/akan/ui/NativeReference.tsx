import { usePage } from "@apps/akan/client";
import {
  isNativeCallable,
  nativeImportOf,
  type NativePlatform,
  nativePlatforms,
  nativePlatformsOf,
  nativeSetupNoteOf,
  nativeSetupOf,
  type NativeState,
  nativeStatesOf,
} from "@apps/akan/common";
import { Scroll } from "@libs/util/ui";
import { cn } from "akanjs/client";
import { Link } from "akanjs/ui";
import type { ReactNode } from "react";
import { Code } from "./Code";
import { Divider } from "./Divider";
import { Docs } from "./Docs";

const markOf: Record<NativeState, string> = {
  full: "jelly tint-primary font-black text-[0.6875rem] text-primary-foreground",
  partly: "border-2 border-primary bg-linear-to-r from-primary from-50% to-transparent to-50%",
  none: "border border-foreground/25 border-dashed",
};

const NativeMark = ({ state, label }: { state: NativeState; label: string }) => (
  <span
    role="img"
    aria-label={label}
    title={label}
    className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full", markOf[state])}
  >
    {state === "full" ? "✓" : null}
  </span>
);

const stateNames = {
  full: { en: "Works", ko: "됩니다" },
  partly: { en: "Partly", ko: "일부만 됩니다" },
  none: { en: "Not there", ko: "없습니다" },
};

export const NativeLegend = () => {
  const { l } = usePage();
  return (
    <div className="my-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-foreground/70">
      {(["full", "partly", "none"] as const).map((state) => (
        <span key={state} className="inline-flex items-center gap-1.5">
          <NativeMark state={state} label={l.trans(stateNames[state])} />
          {l.trans(stateNames[state])}
        </span>
      ))}
      <span className="w-full">
        {l.trans({
          en: "A feature's own page says what is missing where it works only partly.",
          ko: "일부만 되는 곳에서 무엇이 빠지는지는 기능마다 나와 있습니다.",
        })}
      </span>
    </div>
  );
};

export interface NativeRow {
  id: string;
  name: string;
  desc: ReactNode;
}

interface NativeTableProps {
  href: string;
  items: NativeRow[];
}

const tableGrid = "grid-cols-6 items-center md:grid-cols-[minmax(0,1fr)_repeat(6,3.75rem)]";

export const NativeTable = ({ href, items }: NativeTableProps) => {
  const { l } = usePage();
  return (
    <div className="studio-lift my-5 rounded-2xl border border-foreground/8 bg-card/80 text-sm">
      <div className={cn(tableGrid, "hidden border-b border-foreground/8 px-4 py-2.5 md:grid")}>
        <span />
        {nativePlatforms.map((platform) => (
          <span key={platform.key} className="text-center text-xs font-bold whitespace-nowrap text-foreground">
            {l.trans(platform)}
          </span>
        ))}
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          className={cn(
            tableGrid,
            "grid gap-y-2 border-b border-foreground/6 px-2 py-3 transition-colors last:border-b-0 hover:bg-foreground/3 md:px-4 md:py-2.5",
          )}
        >
          <div className="col-span-6 px-1 md:col-span-1 md:px-0 md:pr-4">
            <Link
              href={`${href}#${item.id}`}
              className="font-bold text-foreground underline decoration-primary/40 underline-offset-4 hover:text-primary"
            >
              {item.name}
            </Link>
            <div className="mt-0.5 leading-snug text-foreground/75">
              <Docs.CodeText>{item.desc}</Docs.CodeText>
            </div>
          </div>
          {nativeStatesOf(item.id).map(({ platform, state, reason }, idx) => {
            const name = nativePlatforms[idx] ? l.trans(nativePlatforms[idx]) : platform;
            const label = `${name}: ${l.trans(stateNames[state])}${reason ? `, ${l.trans(reason).replaceAll("`", "")}` : ""}`;
            return (
              <span key={platform} className="flex flex-col items-center gap-1">
                <NativeMark state={state} label={label} />
                <span aria-hidden className="text-[0.625rem] whitespace-nowrap text-foreground/60 md:hidden">
                  {name}
                </span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

const NativeSupportCard = ({ id, from }: { id: string; from?: string }) => {
  const { l } = usePage();
  const setup = nativeSetupOf(id);
  const states = nativeStatesOf(id);
  return (
    <div className="studio-lift my-5 rounded-2xl border border-foreground/8 bg-card/80 px-4 py-3.5 text-sm md:px-5">
      <div className="grid gap-x-5 gap-y-1.5 md:grid-cols-[auto_minmax(0,1fr)]">
        <span className="font-bold text-foreground/55">{l.trans({ en: "Import", ko: "가져오기" })}</span>
        {from === "" ? (
          <span className="text-foreground/80">
            {l.trans({ en: "Nothing: the page uses the web's own calls.", ko: "없습니다. 웹의 호출을 그대로 씁니다." })}
          </span>
        ) : (
          <code className="min-w-0 font-mono wrap-anywhere text-foreground">{from ?? nativeImportOf(id)}</code>
        )}
        <span className="mt-1 font-bold text-foreground/55 md:mt-0">akan.config.ts</span>
        {setup ? (
          <code className="min-w-0 font-mono wrap-anywhere text-foreground">{setup}</code>
        ) : (
          <span className="text-foreground/80">
            <Docs.CodeText>{l.trans(nativeSetupNoteOf(id))}</Docs.CodeText>
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-foreground/8 pt-3">
        {nativePlatforms.map((platform, idx) => {
          const state = states[idx]?.state ?? "none";
          return (
            <span
              key={platform.key}
              className={cn(
                "inline-flex items-center gap-1.5 font-semibold",
                state === "none" ? "text-foreground/45" : "text-foreground",
              )}
            >
              <NativeMark state={state} label={l.trans(stateNames[state])} />
              {l.trans(platform)}
            </span>
          );
        })}
      </div>
      <NativeReasons id={id} />
    </div>
  );
};

const NativeReasons = ({ id }: { id: string }) => {
  const { l } = usePage();
  const lines = new Map<string, string[]>();
  nativeStatesOf(id).forEach(({ reason }, idx) => {
    const platform = nativePlatforms[idx];
    if (!reason || !platform) return;
    const text = l.trans(reason);
    lines.set(text, [...(lines.get(text) ?? []), l.trans(platform)]);
  });
  if (!lines.size) return null;
  return (
    <ul className="mt-3 space-y-1 text-foreground/75">
      {[...lines].map(([text, names]) => (
        <li key={text}>
          <span className="font-semibold text-foreground">{names.join(", ")}</span>:{" "}
          <Docs.CodeText>{text}</Docs.CodeText>
        </li>
      ))}
    </ul>
  );
};

export interface NativeCall {
  /** `name(args)` for a call or a hook, the bare name for an event. */
  key: string;
  type?: string;
  desc: ReactNode;
}

/** The line of a task page that leads to a feature's calls: `to` is a page of the section and the plugin's id. */
export const NativeMore = ({ to }: { to: `${string}#${string}` }) => {
  const { l } = usePage();
  return (
    <div className="my-4">
      {l.trans({ en: "Every call and event, and where each works:", ko: "모든 호출과 이벤트, 되는 플랫폼:" })}{" "}
      <Link
        href={`/references/akanjs/native/${to}`}
        className="font-semibold text-primary underline underline-offset-4"
      >
        akanjs/client/native/{to.split("#")[1]}
      </Link>
    </div>
  );
};

interface NativeFeatureProps {
  id: string;
  title: string;
  desc: ReactNode;
  /** The import line where a page uses a hook of another entry instead of the plugin itself; empty where it imports nothing. */
  from?: string;
  calls?: NativeCall[];
  code?: string;
  notes?: ReactNode[];
  task?: { href: string; label: string };
}

export const NativeFeature = ({ id, title, desc, from, calls = [], code, notes = [], task }: NativeFeatureProps) => {
  const { l } = usePage();
  const states = nativeStatesOf(id);
  const isThere = (platform: NativePlatform) =>
    isNativeCallable(id, platform) && states.some((entry) => entry.platform === platform && entry.state !== "none");

  const tagsOf = (key: string) => {
    const isEvent = !key.includes("(");
    const on = nativePlatformsOf(id, isEvent ? "events" : "methods", key.split("(")[0] ?? key);
    const names = on ? nativePlatforms.filter((platform) => on.includes(platform.key)) : [];
    const isNarrow = nativePlatforms.some((platform) => on && isThere(platform.key) && !on.includes(platform.key));
    return [
      ...(isEvent ? [l.trans({ en: "event", ko: "이벤트" })] : []),
      ...(isNarrow && names.length ? [names.map((platform) => l.trans(platform)).join(", ")] : []),
    ];
  };

  return (
    <Scroll.Slide id={id} title={title}>
      <Docs.Title>{title}</Docs.Title>
      <Docs.Description>
        <div>{desc}</div>
      </Docs.Description>
      <NativeSupportCard id={id} from={from} />
      {task ? (
        <Docs.Description>
          <div>
            {l.trans({ en: "Step by step:", ko: "차근차근 따라 하기:" })}{" "}
            <Link href={task.href} className="font-semibold text-primary underline underline-offset-4">
              {task.label}
            </Link>
          </div>
        </Docs.Description>
      ) : null}
      {calls.length ? <Docs.OptionTable items={calls.map((call) => ({ ...call, tags: tagsOf(call.key) }))} /> : null}
      {code ? <Code.Snippet className="w-full" title={l.trans({ en: "Example", ko: "예시" })} code={code} /> : null}
      {notes.length ? (
        <Docs.Description>
          <ul className="my-4 list-disc space-y-2 pl-5 text-foreground/80 marker:text-primary">
            {notes.map((note, idx) => (
              <li key={idx}>
                <Docs.CodeText>{note}</Docs.CodeText>
              </li>
            ))}
          </ul>
        </Docs.Description>
      ) : null}
      <Divider className="mt-12 mb-10" />
    </Scroll.Slide>
  );
};
