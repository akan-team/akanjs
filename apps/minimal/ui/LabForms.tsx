"use client";
import { dayjs } from "akanjs/base";
import { Field, Input, Radio, Select, Switch } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

export const LabForms = () => {
  const [text, setText] = useState("");
  const [pw, setPw] = useState("");
  const [num, setNum] = useState<number | null>(3);
  const [checked, setChecked] = useState(false);
  const [name, setName] = useState<string | null>("Ada");
  const [price, setPrice] = useState<number | null>(1200);
  const [notify, setNotify] = useState(true);
  const [plan, setPlan] = useState<string>("pro");
  const [status, setStatus] = useState<string>("ready");
  const [leave, setLeave] = useState("annual");
  const [switchOn, setSwitchOn] = useState(true);
  const [date, setDate] = useState(dayjs());
  return (
    <LabShell title="Forms">
      <LabSection title="Input" note="controlled value/onChange · 변형: Password/Number/Checkbox">
        <div className="flex max-w-sm flex-col gap-3">
          <Input value={text} onChange={setText} placeholder="검색어" inputStyleType="underline" />
          <Input.Password value={pw} onChange={setPw} validate={() => true} placeholder="비밀번호" />
          <Input.Number value={num} onChange={setNum} />
          <label className="flex items-center gap-2 text-sm">
            <Input.Checkbox checked={checked} onChange={setChecked} /> 약관 동의
          </label>
        </div>
      </LabSection>
      <LabSection title="Field" note="label + 검증 래퍼가 붙은 타입별 컨트롤">
        <div className="flex max-w-sm flex-col gap-4">
          <Field.Text label="이름" value={name} onChange={setName} nullable={false} />
          <Field.Number label="가격" value={price} onChange={setPrice} unit="원" />
          <Field.Switch label="알림" value={notify} onChange={setNotify} onDesc="켜짐" offDesc="꺼짐" />
          <Field.ToggleSelect label="플랜" items={["free", "pro", "team"]} value={plan} onChange={setPlan} />
          <Field.Date label="날짜" value={date} onChange={setDate} />
        </div>
      </LabSection>
      <LabSection title="Select" note="검색/멀티 지원 커스텀 셀렉트">
        <div className="max-w-sm">
          <Select label="상태" value={status} options={["ready", "running", "done"]} onChange={(v) => setStatus(v)} />
          <p className="mt-2 text-xs text-foreground/60">value: {status}</p>
        </div>
      </LabSection>
      <LabSection title="Radio / Switch" note="라디오 그룹 · Radix Switch (variant)">
        <div className="flex flex-col gap-4">
          <Radio className="flex gap-5" value={leave} onChange={(v) => setLeave(String(v))}>
            {["annual", "sick", "unpaid"].map((t, idx) => (
              <Radio.Item key={idx} value={t}>
                {t}
              </Radio.Item>
            ))}
          </Radio>
          <div className="flex items-center gap-4">
            <Switch checked={switchOn} onChange={setSwitchOn} variant="accent" />
            <span className="text-sm text-foreground/70">{switchOn ? "on" : "off"}</span>
          </div>
        </div>
      </LabSection>
    </LabShell>
  );
};
