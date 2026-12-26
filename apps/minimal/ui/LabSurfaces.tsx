import { Button } from "akanjs/ui";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";
import { appBox, appCard } from "./Recipe";

const CARD_TONES = ["muted", "card", "glass"] as const;
const BOX_TONES = ["default", "muted", "primary", "success", "warning", "info", "outline"] as const;
const SURFACE_BTN_VARIANTS = ["primary", "secondary", "outline", "ghost", "destructive"] as const;
const SURFACE_BTN_SIZES = ["xs", "sm", "md", "lg"] as const;
const BOX_PADDINGS = ["sm", "md", "lg"] as const;

export const LabSurfaces = () => (
  <LabShell title="Surfaces">
    <LabSection title="Card" note="appCard recipe · tone(muted/card/glass) — radius/padding 은 호출부에서 조합">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {CARD_TONES.map((tone) => (
          <div key={tone} className={appCard({ tone }, "rounded-box p-4")}>
            <div className="text-sm font-medium">{tone}</div>
            <p className="mt-1 text-xs text-foreground/60">{`appCard({ tone: "${tone}" })`}</p>
          </div>
        ))}
      </div>
      <div className={appCard({ tone: "card" }, "mt-4 max-w-sm overflow-hidden rounded-box")}>
        <div className="border-b border-border px-4 py-3">
          <div className="font-semibold">프로 플랜</div>
          <div className="text-xs text-card-foreground/60">월 정기 결제</div>
        </div>
        <div className="px-4 py-4 text-sm text-card-foreground/75">
          header/body/footer 를 tone:card 표면 위에 조립합니다.
          <div className="mt-3 flex items-baseline gap-1">
            <span className="text-2xl font-bold text-foreground">₩12,000</span>
            <span className="text-xs text-card-foreground/60">/월</span>
          </div>
        </div>
        <div className="flex gap-2 border-t border-border px-4 py-3">
          <Button size="sm" variant="primary">
            구독
          </Button>
          <Button size="sm" variant="ghost">
            자세히
          </Button>
        </div>
      </div>
    </LabSection>
    <LabSection title="Box" note="appBox recipe · tone × padding — 톤으로 강조하는 콜아웃/패널 표면">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {BOX_TONES.map((tone) => (
          <div key={tone} className={appBox({ tone })}>
            <div className="text-sm font-medium">{tone}</div>
            <p className="mt-1 text-xs text-foreground/60">{`tone: "${tone}"`}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {BOX_PADDINGS.map((padding) => (
          <div key={padding} className={appBox({ tone: "primary", padding })}>
            padding: {padding}
          </div>
        ))}
      </div>
    </LabSection>
    <LabSection title="Button" note="프레임워크 Button/buttonRecipe · variant × size — 전체 매트릭스는 /lab/buttons">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {SURFACE_BTN_VARIANTS.map((v) => (
            <Button key={v} variant={v}>
              {v}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {SURFACE_BTN_SIZES.map((sz) => (
            <Button key={sz} variant="outline" size={sz}>
              {sz}
            </Button>
          ))}
        </div>
      </div>
    </LabSection>
  </LabShell>
);
