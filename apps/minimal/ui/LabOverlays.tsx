"use client";
import { BottomSheet, Button, buttonRecipe, Dialog, Dropdown, Menu, Modal, Popconfirm, Switch, Tab } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

export const LabOverlays = () => {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [menuKey, setMenuKey] = useState("home");
  const [menuModal, setMenuModal] = useState(false);
  const [menuNotify, setMenuNotify] = useState(true);
  const [nestedModal, setNestedModal] = useState(false);
  return (
    <LabShell title="Overlays">
      <LabSection
        title="Modal"
        note="controlled open/onCancel · 드래그·ESC 닫힘 내장 · 본문 안 Dropdown 은 평소대로 닫힘"
      >
        <Button variant="primary" onClick={() => setOpen(true)}>
          Modal 열기
        </Button>
        <Modal
          open={open}
          onCancel={() => setOpen(false)}
          title="Modal"
          action={
            <Button size="sm" onClick={() => setOpen(false)}>
              닫기
            </Button>
          }
        >
          <div className="flex w-full items-center justify-between gap-4">
            <p className="text-sm text-foreground/70">controlled Modal 본문입니다.</p>
            <Dropdown
              value="⋮"
              content={
                <>
                  <li>
                    <button
                      type="button"
                      className="w-full rounded px-3 py-1.5 text-left hover:bg-muted"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNestedModal(true);
                      }}
                    >
                      이름 변경
                    </button>
                    <Modal
                      open={nestedModal}
                      onCancel={() => setNestedModal(false)}
                      title="모달 안 메뉴에서 연 모달"
                      action={
                        <Button size="sm" onClick={() => setNestedModal(false)}>
                          닫기
                        </Button>
                      }
                    >
                      <p className="text-sm text-foreground/70">아래 모달은 그대로 열려 있어야 합니다.</p>
                    </Modal>
                  </li>
                  <li>
                    <button type="button" className="w-full rounded px-3 py-1.5 text-left hover:bg-muted">
                      보관
                    </button>
                  </li>
                </>
              }
            />
          </div>
        </Modal>
      </LabSection>
      <LabSection title="Dialog" note="headless 컴파운드(Trigger/Modal/Title/Content/Action) · 자체 상태">
        <Dialog defaultOpen={false}>
          <Dialog.Trigger>
            <span className={buttonRecipe({ variant: "outline" })}>Dialog 열기</span>
          </Dialog.Trigger>
          <Dialog.Modal>
            <Dialog.Title>커스텀 다이얼로그</Dialog.Title>
            <Dialog.Content>헤드리스 파츠를 직접 조립합니다.</Dialog.Content>
            <Dialog.Action>
              <span className={buttonRecipe()}>확인</span>
            </Dialog.Action>
          </Dialog.Modal>
        </Dialog>
      </LabSection>
      <LabSection
        title="Dropdown"
        note="외부 클릭 닫힘 · 메뉴에서 연 모달은 살아남음 · data-dropdown-keep-open 항목은 메뉴를 닫지 않음"
      >
        <Dropdown
          value="Actions ▾"
          buttonClassName="border border-input"
          content={
            <>
              <li>
                <button
                  type="button"
                  className="w-full rounded px-3 py-1.5 text-left hover:bg-muted"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuModal(true);
                  }}
                >
                  편집
                </button>
                <Modal
                  open={menuModal}
                  onCancel={() => setMenuModal(false)}
                  title="메뉴에서 연 모달"
                  action={
                    <Button size="sm" onClick={() => setMenuModal(false)}>
                      닫기
                    </Button>
                  }
                >
                  <p className="text-sm text-foreground/70">
                    본문을 아무 데나 클릭해도 닫히지 않고, 배경을 누르면 정상적으로 닫힙니다.
                  </p>
                </Modal>
              </li>
              <li data-dropdown-keep-open="" className="flex items-center gap-2 px-3 py-1.5">
                <Switch checked={menuNotify} onChange={(checked) => setMenuNotify(checked)} />
                <span className="text-sm">알림</span>
              </li>
              <li>
                <button type="button" className="w-full rounded px-3 py-1.5 text-left hover:bg-muted">
                  복제
                </button>
              </li>
            </>
          }
        />
      </LabSection>
      <LabSection title="Popconfirm" note="위험 액션 인라인 확인">
        <Popconfirm title="정말 삭제할까요?" onConfirm={() => {}}>
          <button type="button" className={buttonRecipe({ variant: "destructive", size: "sm" })}>
            삭제
          </button>
        </Popconfirm>
      </LabSection>
      <LabSection title="BottomSheet" note="모바일 하단 시트 (half)">
        <Button variant="outline" onClick={() => setSheet(true)}>
          BottomSheet 열기
        </Button>
        <BottomSheet type="half" open={sheet} onCancel={() => setSheet(false)}>
          <div className="p-5">
            <div className="font-semibold">Bottom Sheet</div>
            <p className="mt-2 text-sm text-foreground/70">half 타입 시트입니다.</p>
            <Button className="mt-4" variant="primary" size="sm" onClick={() => setSheet(false)}>
              닫기
            </Button>
          </div>
        </BottomSheet>
      </LabSection>
      <LabSection title="Menu" note="가로 메뉴 · 활성 키 강조">
        <Menu
          mode="horizontal"
          selectedKeys={[menuKey]}
          onClick={({ key }) => setMenuKey(key)}
          items={[
            { key: "home", label: "Home" },
            { key: "orders", label: "Orders" },
            { key: "settings", label: "Settings" },
          ]}
        />
        <p className="mt-2 text-xs text-foreground/50">selected: {menuKey}</p>
      </LabSection>
      <LabSection title="Tab" note="menu 매칭 패널 · 자체 상태">
        <Tab defaultMenu="a">
          <Tab.Menus className="flex gap-2">
            <Tab.Menu
              menu="a"
              className={buttonRecipe({ variant: "ghost", size: "sm" })}
              activeClassName="bg-primary text-primary-foreground"
            >
              Tab A
            </Tab.Menu>
            <Tab.Menu
              menu="b"
              className={buttonRecipe({ variant: "ghost", size: "sm" })}
              activeClassName="bg-primary text-primary-foreground"
            >
              Tab B
            </Tab.Menu>
          </Tab.Menus>
          <Tab.Panel menu="a" className="p-3 text-sm text-foreground/70">
            패널 A 내용
          </Tab.Panel>
          <Tab.Panel menu="b" className="p-3 text-sm text-foreground/70">
            패널 B 내용
          </Tab.Panel>
        </Tab>
      </LabSection>
    </LabShell>
  );
};
