import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

const SWATCHES = [
  { name: "background / foreground", cls: "bg-background text-foreground border border-border" },
  { name: "primary", cls: "bg-primary text-primary-foreground" },
  { name: "secondary", cls: "bg-secondary text-secondary-foreground" },
  { name: "accent", cls: "bg-accent text-accent-foreground" },
  { name: "muted", cls: "bg-muted text-muted-foreground" },
  { name: "success", cls: "bg-success text-success-foreground" },
  { name: "warning", cls: "bg-warning text-warning-foreground" },
  { name: "destructive", cls: "bg-destructive text-destructive-foreground" },
  { name: "info", cls: "bg-info text-info-foreground" },
  { name: "card", cls: "bg-card text-card-foreground border border-border" },
];

export const LabTokens = () => (
  <LabShell title="Tokens">
    <LabSection title="색상 토큰" note="시맨틱 토큰 = 유일한 색 어휘 (raw 팔레트는 어휘 폐쇄로 차단됨)">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {SWATCHES.map((s) => (
          <div key={s.name} className={`flex h-16 items-end rounded-box p-2 text-xs ${s.cls}`}>
            {s.name}
          </div>
        ))}
      </div>
    </LabSection>
    <LabSection title="Radius" note="--radius-box / --radius-field 토큰">
      <div className="flex flex-wrap gap-4">
        <div className="flex h-20 w-28 items-center justify-center rounded-box border border-border bg-muted text-xs text-muted-foreground">
          rounded-box
        </div>
        <div className="flex h-20 w-28 items-center justify-center rounded-field border border-border bg-muted text-xs text-muted-foreground">
          rounded-field
        </div>
      </div>
    </LabSection>
  </LabShell>
);
