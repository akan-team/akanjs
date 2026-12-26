"use client";
import { Button, Clipboard, Copy, Pagination, ToggleSelect } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";
import { appBox } from "./Recipe";

const BTN_VARIANTS = ["primary", "secondary", "outline", "ghost", "destructive", "success", "warning", "link"] as const;
const BTN_SIZES = ["xs", "sm", "md", "lg"] as const;

export const LabButtons = () => {
  const [syncTaps, setSyncTaps] = useState(0);
  const [page, setPage] = useState(3);
  const [role, setRole] = useState<string>("member");
  const [tags, setTags] = useState<string[]>(["new"]);
  return (
    <LabShell title="Buttons">
      <LabSection title="Button" note="variant × size · 기본값 primary/md · 아래 매트릭스는 핸들러 없는 순수 표시용">
        <div className="flex flex-col gap-3">
          {BTN_VARIANTS.map((v) => (
            <div key={v} className="flex flex-wrap items-center gap-2">
              <span className="w-20 shrink-0 font-mono text-xs text-foreground/60">{v}</span>
              {BTN_SIZES.map((sz) => (
                <Button key={sz} variant={v} size={sz}>
                  {v} {sz}
                </Button>
              ))}
            </div>
          ))}
        </div>
      </LabSection>
      <LabSection
        title="동기 / 비동기 — 고르는 게 아니라 반환값으로 결정된다"
        note="onClick 이 promise 를 반환하면 로딩→성공 상태머신이 켜지고, 아무것도 반환하지 않으면 평범한 버튼이다. async 플래그도, 별도 컴포넌트도 없다."
      >
        <div className="flex flex-col gap-4">
          <div className={appBox({ tone: "muted" }, "font-mono text-xs leading-relaxed")}>
            <div className="text-foreground/60">{`<Button onClick={close}>            // 반환 없음 → 평범한 버튼`}</div>
            <div className="text-foreground/60">{`<Button onClick={() => save()}>     // promise 반환 → 로딩 → 성공`}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 font-mono text-xs text-foreground/60">동기</span>
            <Button variant="outline" onClick={() => setSyncTaps(syncTaps + 1)}>
              누른 횟수 {syncTaps}
            </Button>
            <span className="text-xs text-foreground/60">스피너 없음 · 누름 스케일 피드백만</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 font-mono text-xs text-foreground/60">비동기</span>
            <Button variant="primary" onClick={() => new Promise((r) => setTimeout(r, 900))}>
              저장
            </Button>
            <span className="text-xs text-foreground/60">스피너 → 체크 표시 · 처리 중 중복 클릭 차단</span>
          </div>
        </div>
      </LabSection>
      <LabSection
        title="loadingMode — 두 모드 모두 버튼 크기가 변하지 않는다"
        note="CSS 는 auto 너비를 애니메이션할 수 없어서, 크기가 바뀌는 버튼은 튀는 것 말고 방법이 없다. 그래서 두 모드 다 박스를 고정한다."
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 font-mono text-xs text-foreground/60">hold (기본)</span>
            <Button variant="primary" onClick={() => new Promise((r) => setTimeout(r, 1400))}>
              변경사항 저장하기
            </Button>
            <span className="text-xs text-foreground/60">자식 자리를 그대로 두고 스피너만 겹침 → 박스 = 라벨 크기</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 font-mono text-xs text-foreground/60">replace</span>
            <Button variant="secondary" loadingMode="replace" onClick={() => new Promise((r) => setTimeout(r, 1400))}>
              변경사항 저장하기
            </Button>
            <span className="text-xs text-foreground/60">
              라벨까지 &quot;처리중...&quot; 으로 교차 페이드 → 박스 = 두 라벨 중 넓은 쪽(그래서 idle 에도 그만큼 넓다)
            </span>
          </div>
        </div>
      </LabSection>
      <LabSection title="ToggleSelect" note="단일 = outline + 선택 시 success fill · 다중 지원">
        <div className="flex flex-col gap-4">
          <div>
            <div className="mb-1 font-mono text-xs text-foreground/60">단일 (value: {role})</div>
            <ToggleSelect
              items={["guest", "member", "admin"]}
              value={role}
              nullable={false}
              validate={() => true}
              onChange={(v) => setRole(v)}
            />
          </div>
          <div>
            <div className="mb-1 font-mono text-xs text-foreground/60">다중 (value: {tags.join(", ") || "-"})</div>
            <ToggleSelect.Multi
              items={["new", "hot", "sale", "beta"]}
              value={tags}
              nullable
              validate={() => true}
              onChange={(v) => setTags(v as string[])}
            />
          </div>
        </div>
      </LabSection>
      <LabSection title="Pagination" note="정사각 ghost 버튼 · 활성 페이지 강조">
        <Pagination currentPage={page} total={230} itemsPerPage={10} onPageSelect={setPage} />
        <p className="mt-2 text-xs text-foreground/60">현재 페이지: {page}</p>
      </LabSection>
      <LabSection title="Copy / Clipboard" note="클릭 시 전역 성공 메시지 · 자체 아이콘 토글">
        <div className="flex items-center gap-3">
          <Copy text="https://akanjs.com">
            <Button size="sm" variant="outline">
              링크 복사
            </Button>
          </Copy>
          <Clipboard text="copy me" />
        </div>
      </LabSection>
    </LabShell>
  );
};
