import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "formatters.ts",
    content: `// ===== formatters.ts =====
// Convention: common/ folder — only pure functions that run on both server and client.
// Cannot import window, Bun, process.env, or any runtime-specific API.
// Naming: camelCase .ts, file name = primary export name.
// Scanned by akan sync into common/index.ts barrel automatically.

export function trimString(str: string, maxLength = 50, suffix = "...") {
  if (str.length <= maxLength) return str;
  return str.slice(0, maxLength - suffix.length) + suffix;
}

export function formatKebabToPascal(str: string) {
  return str
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
}

// ---- Expandable additional fields: ----
// File size formatter: 1536 → "1.5 KB"
// export const formatBytes = (bytes: number) => {
//   const units = ["B", "KB", "MB", "GB"];
//   const idx = bytes < 1 ? 0 : Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
//   return \`\${Number((bytes / 1024 ** idx).toFixed(1))} \${units[idx]}\`;
// };
`,
  };
}
