"use client";
import { Badge, Button, buttonRecipe, Field, Input, Modal, Select, Switch, Table, Tooltip } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";
import { appBox, appCard } from "./Recipe";

// Card/Box 는 프레임워크 프리미티브가 아니라 시맨틱 토큰 표면(bg-card/rounded-box/border-border)으로 조립한다.
const ESSENTIAL_STATUSES = [
  { label: "done", variant: "success" },
  { label: "running", variant: "warning" },
  { label: "ready", variant: "secondary" },
] as const;

const ESSENTIAL_ROWS = [
  { id: "a1", name: "Alpha", status: "done" },
  { id: "b2", name: "Beta", status: "running" },
  { id: "c3", name: "Gamma", status: "ready" },
];

export const LabEssentials = () => {
  const [name, setName] = useState<string | null>("Ada");
  const [pw, setPw] = useState("");
  const [qty, setQty] = useState<number | null>(2);
  const [agree, setAgree] = useState(false);
  const [notify, setNotify] = useState(true);
  const [plan, setPlan] = useState<string>("pro");
  const [dark, setDark] = useState(true);
  const [open, setOpen] = useState(false);
  return (
    <LabShell title="Essentials">
      <LabSection title="Card" note="appCard recipe(tone:card) 표면 — header/body/footer 조립 · 전체는 /lab/surfaces">
        <div className={appCard({ tone: "card" }, "max-w-sm overflow-hidden rounded-box")}>
          <div className="border-b border-border px-4 py-3">
            <div className="font-semibold">프로 플랜</div>
            <div className="text-xs text-card-foreground/60">월 정기 결제</div>
          </div>
          <div className="px-4 py-4 text-sm text-card-foreground/75">
            무제한 프로젝트와 우선 지원이 포함됩니다.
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
      <LabSection title="Box" note="appBox recipe · tone 으로 강조 — 전체 톤은 /lab/surfaces">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className={appBox({ tone: "muted" })}>
            <div className="text-sm font-medium">기본 박스</div>
            <p className="mt-1 text-xs text-muted-foreground">tone: muted</p>
          </div>
          <div className={appBox({ tone: "primary" })}>
            <div className="text-sm font-medium text-primary">강조 박스</div>
            <p className="mt-1 text-xs text-primary/70">tone: primary</p>
          </div>
          <div className={appBox({ tone: "outline" })}>
            <div className="text-sm font-medium">아웃라인 박스</div>
            <p className="mt-1 text-xs text-muted-foreground">tone: outline (dashed)</p>
          </div>
        </div>
      </LabSection>
      <LabSection title="Button" note="가장 많이 쓰는 액션 — variant · async 상태머신 내장">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={async () => await new Promise((r) => setTimeout(r, 800))}>
            저장
          </Button>
          <Button variant="outline">취소</Button>
          <Button variant="ghost" size="sm">
            더보기
          </Button>
          <Button variant="destructive" size="sm">
            삭제
          </Button>
        </div>
      </LabSection>
      <LabSection title="Input" note="controlled value/onChange · Password/Number/Checkbox 변형">
        <div className="flex max-w-sm flex-col gap-3">
          <Input value={name ?? ""} onChange={(v) => setName(v)} placeholder="이름" inputStyleType="underline" />
          <Input.Password value={pw} onChange={setPw} validate={() => true} placeholder="비밀번호" />
          <Input.Number value={qty} onChange={setQty} />
          <label className="flex items-center gap-2 text-sm">
            <Input.Checkbox checked={agree} onChange={setAgree} /> 약관에 동의합니다
          </label>
        </div>
      </LabSection>
      <LabSection title="Field" note="label + 검증 래퍼가 붙은 타입별 폼 컨트롤">
        <div className="flex max-w-sm flex-col gap-4">
          <Field.Text label="이름" value={name} onChange={setName} nullable={false} />
          <Field.Switch label="알림 받기" value={notify} onChange={setNotify} onDesc="켜짐" offDesc="꺼짐" />
          <Field.ToggleSelect label="플랜" items={["free", "pro", "team"]} value={plan} onChange={setPlan} />
        </div>
      </LabSection>
      <LabSection title="Select" note="검색/멀티 지원 커스텀 셀렉트">
        <div className="max-w-sm">
          <Select label="플랜" value={plan} options={["free", "pro", "team"]} onChange={(v) => setPlan(v)} />
        </div>
      </LabSection>
      <LabSection title="Badge · Switch · Tooltip" note="상태 표시 · 토글 · 힌트">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {ESSENTIAL_STATUSES.map((s) => (
              <Badge key={s.label} variant={s.variant}>
                {s.label}
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Switch checked={dark} onChange={setDark} variant="accent" />
            <span className="text-sm text-foreground/70">다크 모드 {dark ? "on" : "off"}</span>
          </div>
          <Tooltip content="도움말 텍스트">
            <span className={buttonRecipe({ variant: "outline", size: "sm" })}>hover 힌트</span>
          </Tooltip>
        </div>
      </LabSection>
      <LabSection title="Modal" note="controlled open/onCancel · ESC·드래그 닫힘 내장">
        <Button variant="primary" onClick={() => setOpen(true)}>
          Modal 열기
        </Button>
        <Modal
          open={open}
          onCancel={() => setOpen(false)}
          title="확인"
          action={
            <Button size="sm" onClick={() => setOpen(false)}>
              닫기
            </Button>
          }
        >
          <p className="text-sm text-foreground/70">자주 쓰는 확인용 모달 본문입니다.</p>
        </Modal>
      </LabSection>
      <LabSection title="Table" note="columns/dataSource + render · 상태 컬럼은 Badge 로">
        <Table
          columns={[
            { title: "ID", dataIndex: "id" },
            { title: "Name", dataIndex: "name" },
            {
              title: "Status",
              dataIndex: "status",
              render: (text) => (
                <Badge variant={text === "done" ? "success" : text === "running" ? "warning" : "secondary"}>
                  {String(text)}
                </Badge>
              ),
            },
          ]}
          dataSource={ESSENTIAL_ROWS}
        />
      </LabSection>
    </LabShell>
  );
};
