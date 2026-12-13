import type { AppInfo, LibInfo } from "akanjs";

interface Dict {
  model: string;
  serverMode?: string;
  sysType?: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const filename = `${dict.model}.abstract.md`;
  if (dict.serverMode === "batch")
    return {
      filename,
      content: `# ${dict.model} Service Abstract
The ${dict.sysType === "lib" ? "library" : "app"}'s own service module. It owns no endpoint, job or state yet.

## Rules
- \`serverMode: "batch"\` mounts it only in a \`batch\` or \`all\` process, so it suits cron and queue work; an endpoint a
  page calls belongs in a module from \`akan create-service\`.
`,
    };
  return {
    filename,
    content: `# ${dict.model} Service Abstract

<One sentence: the workflow or integration this service owns, stated as fact.>

## Rules

- <An invariant the code obeys but cannot explain: a lifetime, a refusal, an ordering, and its reason.>
- <Two to five of them. If the service moves something through states, end the file with one arrow line.>
`,
  };
}
