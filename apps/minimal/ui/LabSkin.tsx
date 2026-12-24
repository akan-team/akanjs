"use client";
import { Badge, Button, buttonRecipe, Input, Select } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

const SkinInputs = () => {
  const [query, setQuery] = useState("select * from ships");
  const [status, setStatus] = useState<string>("ready");
  return (
    <div className="flex max-w-sm flex-col gap-3">
      <Input value={query} onChange={setQuery} placeholder="쿼리" />
      <Select label="상태" value={status} options={["ready", "running", "done"]} onChange={(v) => setStatus(v)} />
      <span className="font-mono text-xs text-foreground/45">value: {query || "(빈 값)"}</span>
    </div>
  );
};

// 이 라우트 서브트리엔 page/(home)/lab/skin/_overrides.tsx 가 recipe 세 슬롯(button/badge/input)을 네온 스킨으로 교체.
// 아래 컴포넌트들은 코드 변경 없이 네온으로 렌더되고, 동작(로딩/성공, controlled value)은 프레임워크 그대로다.
export const LabSkin = () => (
  <LabShell title="Recipe Override">
    <LabSection
      title="네온 스킨 주입"
      note="_overrides.tsx 가 recipes.button → neonButtonRecipe 로 교체. <Button> 호출 코드는 그대로."
    >
      <div className="flex flex-col gap-3">
        {(["primary", "secondary", "destructive", "success", "outline", "ghost"] as const).map((v) => (
          <div key={v} className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 font-mono text-xs text-foreground/50">{v}</span>
            <Button variant={v}>{v}</Button>
          </div>
        ))}
      </div>
    </LabSection>
    <LabSection
      title="badge 슬롯도 같이"
      note="recipes.badge → neonBadgeRecipe. 같은 <Badge variant> 호출이 채움 대신 각진 외곽선 + 글로우로 렌더된다."
    >
      <div className="flex flex-wrap gap-2">
        {(["default", "primary", "success", "warning", "error", "outline"] as const).map((v) => (
          <Badge key={v} variant={v}>
            {v}
          </Badge>
        ))}
      </div>
    </LabSection>
    <LabSection
      title="input 슬롯도 같이"
      note="recipes.input → neonInputRecipe. Input/TextArea 가 이 슬롯으로 셸을 그리므로 함께 바뀐다. Select 는 자기 클래스를 써서 그대로다."
    >
      <SkinInputs />
    </LabSection>
    <LabSection title="동작은 그대로 (loading → success)" note="스킨만 바뀌고 async 상태머신은 프레임워크 코드 그대로">
      <Button variant="primary" onClick={() => new Promise((resolve) => setTimeout(resolve, 900))}>
        클릭 → 로딩 → 성공
      </Button>
    </LabSection>
    <LabSection
      title="대조: override 를 안 받는 raw recipe"
      note="raw buttonRecipe 호출은 컴포넌트가 아니라 override 대상이 아님 — 같은 variant, 기본 스킨. 클라이언트 버튼은 <Button> 을 쓰고, raw 호출은 <Link>/서버 컴포넌트처럼 컴포넌트를 못 쓰는 자리에만 남긴다."
    >
      <button type="button" className={buttonRecipe({ variant: "primary" })}>
        raw buttonRecipe (기본 스킨)
      </button>
    </LabSection>
  </LabShell>
);
