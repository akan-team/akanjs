import { cn } from "akanjs/client";
import { Suspense } from "react";
import { MarkdownBody } from "./index_";

// `prose` gives typography (headings, bold, lists, code, tables) in a single robustly scanned class —
// the repo convention (see `libs/util/ui/HtmlContent`). `prose-sm` for chat density, `max-w-none` so it
// fills the bubble.
//
// XXX: `prose` resolves only in an app whose stylesheet loads `@plugin "@tailwindcss/typography"`, which none does
// today, so an app that uses this component styles the markdown itself.
const markdownClass = "prose prose-sm max-w-none break-words";

interface MarkdownProps {
  className?: string;
  children: string;
}
export const Markdown = ({ className, children }: MarkdownProps) => {
  return (
    <div className={cn(markdownClass, className)}>
      <Suspense fallback={<p className="whitespace-pre-wrap">{children}</p>}>
        <MarkdownBody>{children}</MarkdownBody>
      </Suspense>
    </div>
  );
};
