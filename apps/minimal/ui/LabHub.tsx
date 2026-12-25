import { Link, ThemeToggle } from "akanjs/ui";

const CATEGORIES = [
  {
    href: "/lab/essentials",
    title: "Essentials",
    desc: "자주 쓰는 컴포넌트 한눈에 — Button · Input · Field · Select · Badge · Switch · Modal · Table",
  },
  { href: "/lab/tokens", title: "Tokens", desc: "색 · radius 토큰 스와치" },
  { href: "/lab/surfaces", title: "Surfaces", desc: "Card · Box · Button — appCard/appBox recipe + 프레임워크 Button" },
  { href: "/lab/buttons", title: "Buttons", desc: "Button · ToggleSelect · Pagination · Copy" },
  { href: "/lab/status", title: "Status", desc: "Badge · Loading · Empty · Tooltip · ObjectId · RecentTime" },
  { href: "/lab/forms", title: "Forms", desc: "Input · Field · Select · Radio · Switch · Date" },
  {
    href: "/lab/overlays",
    title: "Overlays",
    desc: "Modal · Dialog · Dropdown · Popconfirm · BottomSheet · Menu · Tab",
  },
  { href: "/lab/data", title: "Data", desc: "Table · Pagination" },
  { href: "/lab/skin", title: "Recipe Override", desc: "recipe 슬롯 교체 — 동작 유지, look만 네온으로" },
] as const;

export const LabHub = () => (
  <div className="min-h-screen bg-background px-5 pt-6 pb-24 text-foreground">
    <header className="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold">akanjs/ui Lab</h1>
        <p className="mt-1 text-sm text-foreground/60">프리미티브를 카테고리별로 light/dark 에서 확인하세요.</p>
      </div>
      <ThemeToggle themes={["dark", "light"]} />
    </header>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {CATEGORIES.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          className="rounded-box border border-border bg-card p-4 text-card-foreground transition-colors hover:bg-muted"
        >
          <div className="font-semibold">{c.title}</div>
          <div className="mt-1 text-sm text-foreground/55">{c.desc}</div>
        </Link>
      ))}
    </div>
  </div>
);
