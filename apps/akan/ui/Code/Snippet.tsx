import "./styles.css";

import { shownCode } from "@apps/akan/common";
import { cn } from "akanjs/client";
import type { BundledLanguage } from "shiki";

import { CodeView } from "./CodeView";
import { Raw } from "./Raw";

interface SnippetProps {
  className?: string;
  code: string;
  language?: BundledLanguage;
  title?: string;
  copy?: boolean;
  showLineNumbers?: boolean;
  wrapperClassName?: string;
}

export const Snippet = ({
  className,
  code,
  language = "typescript",
  title,
  copy = true,
  showLineNumbers = true,
  wrapperClassName,
}: SnippetProps) => {
  const trimmedCode = code.trim();
  const copyText = getCopyText(trimmedCode, language);
  const lastCode = trimmedCode.slice(-10);
  return (
    <CodeView
      className={cn("my-3 w-fit", className)}
      key={`${title}-${lastCode}`}
      title={title}
      wrapperClassName={wrapperClassName}
      copyText={copy ? copyText : undefined}
    >
      <Raw className="px-2 py-3" language={language} code={trimmedCode} showLineNumbers={showLineNumbers} />
    </CodeView>
  );
};

//? only a shell comment is dropped; in TS a leading # is a private field and in markdown a heading
const getCopyText = (code: string, language: BundledLanguage) => {
  const shown = shownCode(code);
  if (language !== "bash") return shown;
  return shown
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
};
