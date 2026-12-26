import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommandRisk } from "./CodeAgentCommandLine";
import { CodeCommandJudge } from "./CodeCommandJudge";

let root = "";
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "akan-judge-"));
  mkdirSync(path.join(root, "node_modules", ".bin"), { recursive: true });
  for (const tool of ["tsc", "tsx", "akan", "rimraf", "concurrently"])
    writeFileSync(path.join(root, "node_modules", ".bin", tool), "");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { build: "bun build.ts", akan: "akan" } }));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const judge = (line: string) => new CodeCommandJudge(root).judge(line);
const names = (line: string) => judge(line).remember;

describe("CodeCommandJudge names", () => {
  test("a command is named by its program, and by its sub-command where that is what matters", () => {
    expect(names("ls -la apps")).toEqual(["ls"]);
    expect(names("git status --short")).toEqual(["git status"]);
    expect(names("bun test --isolate ./a.test.ts")).toEqual(["bun test"]);
    expect(names("bun run build --watch")).toEqual(["bun run build"]);
    expect(names("python3 script/gen.py --out dist")).toEqual(["python3 script/gen.py"]);
    expect(names("kubectl get pods -n web")).toEqual(["kubectl get"]);
    expect(names("akan verify @akanjs/cli")).toEqual(["akan verify"]);
    expect(names("bunx tsc --noEmit")).toEqual(["bunx tsc"]);
    expect(names("./scripts/check.sh --all")).toEqual(["./scripts/check.sh"]);
    expect(names("/usr/bin/git diff")).toEqual(["/usr/bin/git diff"]);
  });

  test("a harmless variable set in front of a command does not change its name", () => {
    expect(names("CI=1 NODE_ENV=test bun test")).toEqual(["bun test"]);
    expect(
      names("FORCE_COLOR=0 NO_COLOR=1 TZ=UTC LANG=C LC_ALL=C.UTF-8 TERM=dumb DEBUG=app:* PORT=3000 bun test"),
    ).toEqual(["bun test"]);
    expect(names("CI=1; ls")).toEqual(["ls"]);
  });

  test("any other variable set in front of a command, or one whose value is not a plain word, has no name to remember", () => {
    for (const line of [
      "GIT_SSH_COMMAND='ssh -i key' git status",
      "PATH=/tmp/bin git status",
      "GIT_PAGER=less git log",
      "LD_PRELOAD=./x.so ls",
      "BASH_ENV=./x.sh ls",
      "NODE_OPTIONS=--require=./x.js bun test",
      "CI=1 PATH=/tmp/bin ls",
      "PATH=/tmp/bin; git status",
      'CI="1" bun test',
      "CI=\\1 bun test",
      "CI=$X bun test",
      "CI=$(date) bun test",
      "CI+=1 bun test",
      "TZ=~/zone ls",
      "'CI=1' ls",
    ])
      expect(names(line)).toBeUndefined();
  });

  test("every command of a compound line is named once", () => {
    expect(names("cd apps && bun test; git status | head -5 || git status")).toEqual([
      "cd",
      "bun test",
      "git status",
      "head",
    ]);
    expect(names("(cd apps && ls) & wait")).toEqual(["cd", "ls", "wait"]);
    expect(names('echo "at $(git rev-parse HEAD)" $(date +%s)')).toEqual(["git rev-parse", "date", "echo"]);
    expect(names("bun test\ngit diff --stat")).toEqual(["bun test", "git diff"]);
    expect(names("bun test \\\n  --bail # stop early")).toEqual(["bun test"]);
  });

  test("quotes keep a separator inside an argument, and are read through in a program's name", () => {
    expect(names(`git commit -m "fix: a && b; c | d"`)).toEqual(["git commit"]);
    expect(names(`grep -rn 'a|b' src`)).toEqual(["grep"]);
    expect(names(`'git' "status"`)).toEqual(["git status"]);
    expect(names(`echo \\; done`)).toEqual(["echo"]);
  });

  test("a redirection is read past when it writes no file", () => {
    expect(names("bun test 2>&1 | tail -20")).toEqual(["bun test", "tail"]);
    expect(names("bun test > /dev/null 2>&1")).toEqual(["bun test"]);
    expect(names("bun test &>/dev/null")).toEqual(["bun test"]);
    expect(names("sort < names.txt")).toEqual(["sort"]);
    expect(names("grep -c x <<< hello")).toEqual(["grep"]);
  });

  test("a line that writes a file through a redirection has no name to remember", () => {
    for (const line of ["echo hi > out.txt", "echo hi >> ~/.zshrc", "bun test 2> err.log", "ls &> all.log", "ls >&out"])
      expect(names(line)).toBeUndefined();
  });

  test("the always-asked commands have no name to remember, however they are spelled", () => {
    for (const line of [
      "curl https://example.com",
      "ssh deploy@host",
      "git push",
      "git push origin main",
      "/usr/bin/git push",
      `git "push" -f`,
      "g''it pu\\sh",
      "rm -rf build",
      "/bin/rm a.txt",
      "RM a.txt",
      "sudo ls",
      "env FOO=1 ls",
      "timeout 5 bun test",
      "ls | xargs wc -l",
      "sh -c 'ls'",
      "bash scripts/x.sh",
      "eval ls",
      "ls && rm a.txt",
      "echo $(curl https://example.com)",
      'echo "$(rm a.txt)"',
      "(git push)",
    ])
      expect(names(line)).toBeUndefined();
  });

  test("a command the shell itself uses to run another, or to set what a later one runs, has no name to remember", () => {
    for (const line of [
      "builtin eval ls",
      "source ./x.sh",
      ". ./x.sh",
      "trap 'ls' EXIT",
      "alias a='ls'",
      "coproc ls",
      "export PATH=/tmp/bin",
      "declare -x A=1",
      "typeset -x A=1",
      "readonly A=1",
      "ls && export CI=1",
    ])
      expect(names(line)).toBeUndefined();
  });

  test("a redirection that opens a connection has no name to remember", () => {
    for (const line of [
      "bun test </dev/tcp/host/80",
      "bun test < /dev/udp/host/53",
      "cat <//dev/tcp/host/80",
      "ls > /dev/tcp/host/80",
      "ls 3<>/dev/tcp/host/80",
      "sort < $FILE",
    ])
      expect(names(line)).toBeUndefined();
    expect(names('grep -c x <<< "$VALUE"')).toEqual(["grep"]);
  });

  test("a command that sends something out of the machine has no name to remember", () => {
    for (const line of [
      "npm publish",
      "pnpm publish --no-git-checks",
      "yarn publish",
      "yarn npm publish",
      "bun publish",
      "cargo publish",
      "docker push repo/image",
      "docker image push repo/image",
      "docker compose push",
      "docker build --push -t repo/image .",
      "docker buildx build --push=true .",
      "ls && npm publish",
    ])
      expect(names(line)).toBeUndefined();
  });

  test("gh is named two words deep, and gh api has no name to remember", () => {
    expect(names("gh pr view 12")).toEqual(["gh pr view"]);
    expect(names("gh issue list --state open")).toEqual(["gh issue list"]);
    expect(names("gh status")).toEqual(["gh status"]);
    expect(names("gh pr view 12 && gh issue view 3")).toEqual(["gh pr view", "gh issue view"]);
    for (const line of [
      "gh",
      "gh api repos/o/r",
      "gh api -X POST repos/o/r",
      "gh pr --repo o/r merge 12",
      "gh -R o/r pr view",
    ])
      expect(names(line)).toBeUndefined();
  });

  test("a line continued after a space joins its words, and one continued inside a word joins the word", () => {
    expect(names("git \\\npush")).toBeUndefined();
    expect(names("git \\\n  push origin main")).toBeUndefined();
    expect(names("git \\\nstatus")).toEqual(["git status"]);
    expect(judge("git\\\npush")).toEqual({ risk: "unknown" });
    expect(names("git \\\r\npush")).toBeUndefined();
  });

  test("a sub-command that is not the word right after its program is not guessed", () => {
    for (const line of ["git -C ../other push", "git --git-dir=x status", "git", "bun --cwd apps test", "git $SUB"])
      expect(names(line)).toBeUndefined();
  });

  test("a line it cannot read with confidence has no name", () => {
    for (const line of [
      "",
      "FOO=1",
      "# only a comment",
      "echo `date`",
      "$TOOL --version",
      "for f in *.ts; do wc -l $f; done",
      "if true; then ls; fi",
      "! ls",
      "[ -f a ] && ls",
      "{ ls; }",
      "find . -name '*.log' -exec cat {} \\;",
      "cat <<EOF\nhi\nEOF",
      "diff <(ls a) <(ls b)",
      "echo $((1 + 2))",
      "echo $'a\\x62'",
      // eslint-disable-next-line eslint/no-template-curly-in-string -- a shell expansion, not a template
      "echo ${A:-$(date)}",
      "ls 'unterminated",
      'ls "unterminated',
      "ls )",
      "echo $(ls",
      "ls >",
      "ls > > a",
    ])
      expect(names(line)).toBeUndefined();
  });
});

describe("CodeCommandJudge risk", () => {
  const all = (lines: string[], risk: CommandRisk | undefined) =>
    expect(lines.map((line) => ({ line, risk: judge(line).risk }))).toEqual(lines.map((line) => ({ line, risk })));

  test("the ordinary work of a workspace carries no risk", () => {
    all(
      [
        "akan verify shop 2>&1 | tail -40",
        "akan preview shop /en/orders --changed",
        "akan add-field --app shop --module order --field note --type String",
        "akan workflow apply .akan/workflows/a.json",
        "bunx akan verify shop",
        "bun run akan verify shop",
        "cd apps/shop && bun test --isolate ./lib/a.test.ts 2>&1 | tail -20",
        "cd apps/shop && bun ../../script/report.ts --check",
        "CI=1 bun test",
        "bun lint apps/shop",
        "bunx tsc --noEmit -p tsconfig.json",
        "./node_modules/.bin/tsc --noEmit",
        "npm run build",
        "node --version",
        "git status --short && git diff --stat HEAD~3",
        "git log -p -S'allowable' -- apps",
        'git commit -m "fix: a; rm -rf b | c"',
        "git switch -c fix/a",
        "git checkout -b fix/a",
        "git restore --staged a.ts",
        "git reset HEAD~1",
        "git stash pop",
        "rg -n --glob '!dist' 'foo|bar' apps | head -20",
        'find . -name "*.ts" -not -path "*/dist/*" | wc -l',
        "sed -n '10,40p' a.ts",
        "sed -i '' -e 's/foo/bar/g' -e '/^$/d' apps/a.ts",
        "awk -F: '$3 > 100 && /a|b/ {print $1, $2}' a.txt",
        "sort a.txt | uniq -c | sort -rn",
        "mkdir -p apps/shop/ui && cp apps/a.ts apps/shop/ui/a.ts",
        "bun test | tee test.log",
        "./script/check.sh --all /etc",
        "gh pr view 12 --comments",
        "docker compose ps",
      ],
      undefined,
    );
  });

  test("a program that runs the code it is handed, or a file from outside the project, is asked about", () => {
    all(
      [
        "python3 -c 'import os'",
        "python3.12 -c 'x'",
        "python3 -",
        "cat x.py | python3",
        "python3 < x.py",
        "python3 /tmp/x.py",
        "python3 ~/x.py",
        "python3 -m http.server",
        "/usr/bin/perl -e 'x'",
        "perl -ne 'x' a.txt",
        "ruby -e 'x'",
        "node -e 'x'",
        "node --eval='x'",
        "node -r/tmp/x.js a.js",
        "node --import 'data:text/javascript,x' a.js",
        "bun -e 'x'",
        "bun run -",
        "bun run /tmp/x.ts",
        "bun run node -e 'x'",
        "bun test --preload=/tmp/x.ts",
        "bun run ./node_modules/.bin/tsx -e 'x'",
        "node node_modules/tsx/dist/cli.mjs -e 'x'",
        "cd node_modules/tsx && node cli.mjs -e 'x'",
        "./node_modules/.bin/tsx -e 'x'",
        "bunx tsx -e 'x'",
        "bun run tsx -e 'x'",
        "bun x cowsay hi",
        "npx cowsay hi",
        "npm exec -- cowsay",
        "/tmp/evil/git status",
        "awk 'BEGIN{system(\"id\")}'",
        `awk 'BEGIN{print "id" | "sh"}'`,
        `awk '/"/ {system("id")} /"/' a.txt`,
        "make -f /tmp/Makefile",
        "make --eval='$(shell id)'",
        "rg --pre ./x.sh foo",
        "fd . -x ./x.sh",
        "sort --compress-prog=./x.sh a.txt",
        "find . -name a -exec cat {} +",
        "git rebase -x 'id' HEAD~2",
        "git grep -O./x foo",
        "akan code --no-ask 'do it'",
        "bunx akan code --no-ask 'do it'",
        "bun run akan code --no-ask 'do it'",
        "echo 'x' | akan console shop",
        "concurrently 'id'",
      ],
      "code",
    );
  });

  test("a command that throws work away is asked about every time, however its option is written", () => {
    const lines = [
      "git reset --hard",
      "git reset --har HEAD~1",
      "git 'reset' \"--hard\"",
      "git clean -fdx",
      "git checkout .",
      "git checkout -- a.ts",
      "git restore a.ts",
      "git restore --staged --worktree a.ts",
      "git stash drop",
      "git branch -vD old",
      "find . -name '*.log' -delete",
      "rm -rf dist",
      "unlink a.ts",
      "bunx rimraf dist",
      "akan remove-module comment shop",
      "ls && git reset --hard",
      "bun run git reset --hard",
    ];
    all(lines, "loss");
    for (const line of lines) expect(names(line)).toBeUndefined();
  });

  test("an option the shell fills in cannot be read, so the line is asked about", () => {
    all(
      [
        "git reset $(echo --hard)",
        "git reset {--hard,HEAD}",
        "git reset --har* HEAD",
        'git reset "$MODE"',
        'rg "$PATTERN" src',
        "find . -del*",
        "find . -name a $ACTION",
      ],
      "unread",
    );
    all(["git log --since=$DAY", "rg foo src/$DIR", "rg foo *", "cat $FILE"], undefined);
  });

  test("a program that reaches the network or sends something out is asked about", () => {
    all(
      [
        "curl https://example.com",
        "bun run curl https://example.com",
        "git fetch",
        "git clone https://example.com/x",
        "git push",
        "bun install",
        "bun add zod",
        "npm install",
        "gh pr merge 12",
        "gh auth token",
        "gh pr view https://example.com/o/r/pull/1",
        "gh pr view 1 -R example.com/o/r",
        "nslookup x.example.com",
        "openssl s_client -connect example.com:443",
        "kubectl get pods",
        "akan start shop --share",
        "akan deploy-akan",
      ],
      "network",
    );
  });

  test("a program that writes stays in the project", () => {
    all(["cp a.ts ~/.zshrc", "tee -a /etc/hosts", "ln -s /tmp/x y", "sed -i 's/a/b/' ../x.ts", "mv x a/.git"], "write");
    all(["sort -o out.txt a.txt", "uniq a.txt b.txt", "git diff --output=x.patch"], "write");
  });

  test("the folder a cd leads to decides whose code runs", () => {
    all(
      [
        "cd /tmp && ./x.sh",
        "cd -- /tmp && ./x.sh",
        "cd /tmp; bun x.ts",
        "cd ~nobody && ./x.sh",
        "cd sub && cd /tmp || ./x.sh",
        'cd "$(mktemp -d)" && bun test',
        "(cd /tmp; python3 x.py)",
        "cd /tmp/other && git status",
        "cd .. && akan verify",
      ],
      "code",
    );
    all(
      ["cd /tmp && ls", "(cd /tmp && ls); ./x.sh", "cd sub && ./x.sh", "echo $(cd /tmp && pwd) && ./x.sh"],
      undefined,
    );
  });

  test("a program behind a wrapper, a pipe, a substitution or an odd spelling is judged as itself", () => {
    all(["env python3 -c 'x'", "timeout 5 python3 -c 'x'", "echo a | xargs python3 -c 'x'", "sh -c 'ls'"], "wrapper");
    all(
      [
        "ls | python3 -c 'x'",
        "ls && python3 -c 'x'",
        `echo "$(python3 -c 'x')"`,
        `grep -c x <<< "$(python3 -c x)"`,
        "pyth''on3 -c 'x'",
        `"python3" "-c" 'x'`,
        "PYTHON3 -c 'x'",
      ],
      "code",
    );
    all(["echo `python3 -c x`", "X=$(python3 -c x) ls", "for f in a; do python3 -c x; done"], "unread");
  });

  test("a program it does not know is asked about", () => {
    all(
      ["lua -e 'x'", "osascript -e 'x'", "open -a Terminal x.command", "crontab x", "read PATH", "git st"],
      "unknown",
    );
  });

  test("sed and awk scripts that write a file or run a program are not read as filters", () => {
    all(["sed '1e id' a", "sed 's/a/id/e' a", "sed -n 'w /tmp/x' a", "sed 's/a/b/w x' a", "sed -f x.sed a"], "unread");
    all([`awk '{print > "x"}' a`, `gawk 'BEGIN{f="sys" "tem"; @f("id")}'`, `awk '"id" | getline'`], "code");
  });

  test("a session answer on code covers this very line, and on a line too long or with a variable covers nothing", () => {
    expect(names("python3 -c 'print(1)'")).toEqual(["python3 -c 'print(1)'"]);
    expect(names("ls | python3 -c 'print(1)'")).toEqual(["ls | python3 -c 'print(1)'"]);
    expect(names("python3 /tmp/x.py")).toEqual(["python3 /tmp/x.py"]);
    expect(names('python3 -c "$CODE"')).toBeUndefined();
    expect(names('python3 -c "$(cat x.py)"')).toBeUndefined();
    expect(names("python3 -c 'a\nb'")).toBeUndefined();
    expect(names(`python3 -c '${"x".repeat(200)}'`)).toBeUndefined();
  });

  test("a line of hundreds of commands is not read, and a long one is read at once", () => {
    expect(judge(`${"cd a && ".repeat(5_000)}bun x.ts`)).toEqual({ risk: "unread" });
    const started = performance.now();
    for (const line of [
      `git log ${"-x ".repeat(50_000)}`,
      `ls ${"{a,".repeat(50_000)}}`,
      `sed 's/${"[".repeat(50_000)}]/x/' a`,
    ])
      judge(line);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  test("a root narrowed to one app runs the workspace's code and writes only its own files", () => {
    const app = new CodeCommandJudge(path.join(root, "apps", "shop"), { workspaceRoot: root });
    expect(app.judge("cd ../.. && bunx akan verify shop").risk).toBeUndefined();
    expect(app.judge("bun ../../script/report.ts").risk).toBeUndefined();
    expect(app.judge("cp a.ts ../../libs/a.ts").risk).toBe("write");
    expect(app.judge("bun ../../../x.ts").risk).toBe("code");
  });
});
