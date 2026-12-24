import { dayjs } from "akanjs/base";
import { Badge, buttonRecipe, Empty, Link, Loading, ObjectId, RecentTime, Tooltip } from "akanjs/ui";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

const BADGE_VARIANTS = ["default", "primary", "secondary", "accent", "success", "warning", "error", "outline"] as const;

export const LabStatus = () => (
  <LabShell title="Status">
    <LabSection title="Badge" note="badgeRecipe · error = destructive 매핑">
      <div className="flex flex-wrap gap-2">
        {BADGE_VARIANTS.map((v) => (
          <Badge key={v} variant={v}>
            {v}
          </Badge>
        ))}
      </div>
    </LabSection>
    <LabSection title="Loading" note="react-icons 스핀 (daisyUI loading-* 대체)">
      <div className="flex items-center gap-8">
        <Loading.Spin />
        <div className="relative h-20 w-40 rounded-box border border-border">
          <Loading.Area />
        </div>
      </div>
      <div className="mt-4 w-64">
        <Loading.ProgressBar value={62} max={100} />
      </div>
    </LabSection>
    <LabSection title="Tooltip" note="CSS hover/focus · variant default/primary/info">
      <div className="flex flex-wrap gap-4">
        <Tooltip content="기본 툴팁">
          <span className={buttonRecipe({ variant: "outline", size: "sm" })}>hover: default</span>
        </Tooltip>
        <Tooltip content="primary 톤" variant="primary" side="bottom">
          <span className={buttonRecipe({ variant: "outline", size: "sm" })}>hover: primary</span>
        </Tooltip>
      </div>
    </LabSection>
    <LabSection title="ObjectId / RecentTime" note="축약 id + 복사 · 상대 시각">
      <div className="flex flex-col gap-2 text-sm">
        <ObjectId id="507f1f77bcf86cd799439011" />
        <div className="text-foreground/70">
          fromNow: <RecentTime date={dayjs().subtract(1, "day")} />
        </div>
        <div className="text-foreground/70">
          auto: <RecentTime date={dayjs().subtract(1, "day")} relative="auto" />
        </div>
        <div className="text-foreground/70">
          always: <RecentTime date={dayjs().subtract(1, "day")} relative="always" />
        </div>
      </div>
    </LabSection>
    <LabSection title="Empty" note="데이터 없음 placeholder + CTA 슬롯">
      <div className="rounded-box border border-border">
        <Empty description="아직 항목이 없습니다">
          <Link href="/lab" className={buttonRecipe({ variant: "primary", size: "sm" })}>
            돌아가기
          </Link>
        </Empty>
      </div>
    </LabSection>
  </LabShell>
);
