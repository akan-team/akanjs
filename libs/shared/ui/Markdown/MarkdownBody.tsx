"use client";
import { RichUrl } from "@libs/shared/common";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const components: Components = {
  a: ({ node: _node, href, children, ...props }) =>
    RichUrl.external(href) ? (
      <a {...props} href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <a {...props} href={href}>
        {children}
      </a>
    ),
};

interface MarkdownBodyProps {
  children: string;
}
/** Read-only GitHub-flavored markdown renderer for assistant chat output. No `rehype-raw`, so embedded raw
 *  HTML is not rendered — no XSS surface. Use `Editor.RichContent` for stored rich-text documents instead. */
export default function MarkdownBody({ children }: MarkdownBodyProps) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
