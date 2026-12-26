import { Layout, ThemeToggle } from "akanjs/ui";
import type { ReactNode } from "react";
import { appNavClass } from "./Recipe";
import { Screen } from "./Screen";

// 모바일 프레임이 페이지 스크롤(.akan-page-content)과 상단 크롬을 소유하므로, 페이지는 자체 overflow 스크롤
// 컨테이너나 sticky 헤더를 만들지 않는다(스택 슬라이드 전환과 충돌 → "렌더 후 이동" 글리치). 기존 stack
// 페이지처럼 <Screen> + Layout.Navbar(프레임 고정 크롬에 포털) 패턴을 따른다.
export const LabShell = ({ title, children }: { title: string; children: ReactNode }) => (
  <Screen className="pb-24">
    <Layout.Navbar className={appNavClass} back right={<ThemeToggle themes={["dark", "light"]} />}>
      <span className="font-semibold">{title}</span>
    </Layout.Navbar>
    {children}
  </Screen>
);
