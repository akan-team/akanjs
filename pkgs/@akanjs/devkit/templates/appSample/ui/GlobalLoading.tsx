import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "GlobalLoading.tsx",
    content: `import { cn } from "akanjs/client";
import { Image } from "akanjs/ui";

// ===== GlobalLoading.tsx =====
// Convention: ui/ folder — reusable visual components. PascalCase .tsx.
// No "use client": it uses no hook, handler or store, so the server draws it and the browser gets only HTML.
// File name = exported component name.
// Scanned by akan sync into ui/index.ts barrel automatically.

interface GlobalLoadingProps {
  className?: string;
  message?: string;
}

export const GlobalLoading = ({ className, message = "Loading..." }: GlobalLoadingProps) => {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-4 py-32", className)}>
      <Image alt="" className="size-12 animate-bounce" height={96} src="/jelly/star.webp" width={96} />
      <span className="text-sm text-foreground/60">{message}</span>
    </div>
  );
};
`,
  };
}
