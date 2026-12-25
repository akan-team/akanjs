interface Dict {
  appName: string;
  owner?: string;
  repoName: string;
}
const withBun = (appName: string) => ({
  quickStart: `Install dependencies, and the \`akan\` CLI at the version of \`akanjs\` this workspace depends on:

\`\`\`bash
bun install
v="$(bun -e "const p=require('./package.json'),v=p.dependencies?.akanjs??p.devDependencies?.akanjs;if(!v){console.error('package.json lists no akanjs in dependencies or devDependencies');process.exit(1)}console.log(v)")" && bun install -g "@akanjs/cli@$v"
\`\`\`

A CLI of another major or minor version refuses to write to the workspace; run \`akan update\` to move both.

Start the app:

\`\`\`bash
akan start ${appName} --open
\`\`\`

Build for production:

\`\`\`bash
akan build ${appName}
\`\`\``,
  commands: [`akan start ${appName}`, `akan build ${appName}`, `akan lint ${appName}`],
});

//? `bun` and `akan` are only in the workspace's node_modules here, where npm and npx find them.
const withNpm = (appName: string) => ({
  quickStart: `Bun and the \`akan\` CLI are among the workspace's dependencies, so Node and npm are all it needs:

\`\`\`bash
npm install
\`\`\`

Start the app:

\`\`\`bash
npx akan start ${appName} --open
\`\`\`

Build for production, and run the build:

\`\`\`bash
npm run build
npm start
\`\`\`

Where this workspace's documents say \`akan <command>\` or \`bun <command>\`, put \`npx\` in front.`,
  commands: [`npx akan start ${appName}`, `npx akan build ${appName}`, `npx akan lint ${appName}`],
});

export default function getContent(_scanInfo: null, dict: Dict, { bunFromNpm = false }: { bunFromNpm?: boolean } = {}) {
  const codespacesUrl = `https://codespaces.new/${dict.owner}/${dict.repoName}?quickstart=1`;
  const codespacesBadge = dict.owner
    ? `[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](${codespacesUrl})`
    : "";
  const { quickStart, commands } = (bunFromNpm ? withNpm : withBun)(dict.appName);

  return {
    filename: "README.md",
    content: `${codespacesBadge}
# ${dict.repoName}

This workspace was created with [Akan.js](https://akanjs.com), a Bun-first full-stack TypeScript framework.

Akan lets you write business code once and connect it across web, server, fetch clients, state, database contracts,
and deployment artifacts with strict conventions.

## Quick Start

${quickStart}

## Project Structure

\`\`\`text
apps/${dict.appName}/
|-- akan.config.ts      # app configuration
|-- page/               # route pages
|-- lib/                # app domain modules
|-- ui/                 # app UI components
|-- env/                # runtime environment contracts
\`-- public/             # static assets

libs/                   # shared libraries for multiple apps
pkgs/                   # local packages, if your workspace grows into them
\`\`\`

## Where To Start

- What each file of a module is for: https://akanjs.com/conventions/module/overview
- Edit \`apps/${dict.appName}/page/_index.tsx\` to change the first page.
- Edit \`apps/${dict.appName}/akan.config.ts\` when the app needs routes, domains, base paths, or deployment options.
- Add business modules under \`apps/${dict.appName}/lib/\` when your app needs typed domain logic.

## Useful Commands

\`\`\`bash
${commands.join("\n")}
\`\`\`

## Learn More

- Akan.js docs: https://akanjs.com/docs
- Package: https://www.npmjs.com/package/akanjs
`,
  };
}
