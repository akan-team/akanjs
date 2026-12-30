"use client";
import { registerClientRuntime } from "akanjs/client";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BottomSheet } from "./BottomSheet";
import { DraggableList } from "./DraggableList";
import { ScreenNavigator } from "./ScreenNavigator";

interface TouchState {
  rows: string[];
  isSheetOpen: boolean;
}

declare global {
  var touchState: () => TouchState;
  var changeRows: (change: (rows: string[]) => string[]) => void;
}

const l = Object.assign((key: string) => key, { trans: (translation: Record<string, string>) => translation.en });
registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);

const screens = ["home", "chat", "me"];

const Page = () => {
  const [rows, setRows] = useState(["one", "two", "three", "four"]);
  const [isSheetOpen, setSheetOpen] = useState(false);
  globalThis.touchState = () => ({ rows, isSheetOpen });
  globalThis.changeRows = setRows;
  return (
    <div style={{ height: 3000 }}>
      <div style={{ height: 150 }}>
        <ScreenNavigator menus={screens}>
          {screens.map((screen) => (
            <ScreenNavigator.Screen key={screen}>
              <div id={screen} style={{ height: 150 }}>
                <ScreenNavigator.NavbarItem menu="chat">to chat</ScreenNavigator.NavbarItem>
                <button type="button">{screen}</button>
              </div>
            </ScreenNavigator.Screen>
          ))}
        </ScreenNavigator>
      </div>
      <button type="button" id="open" onClick={() => setSheetOpen(true)}>
        open the sheet
      </button>
      <div style={{ height: 100 }} />
      <DraggableList onChange={(next: string[]) => setRows(next)} onRemove={() => undefined}>
        {rows.map((row) => (
          <DraggableList.Item key={row} value={row} cursor>
            <span style={{ height: 40 }}>{row}</span>
          </DraggableList.Item>
        ))}
      </DraggableList>
      <BottomSheet type="half" open={isSheetOpen} aria-label="Sheet" onCancel={() => setSheetOpen(false)}>
        <p>body</p>
      </BottomSheet>
    </div>
  );
};

createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
