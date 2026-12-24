"use client";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DefaultDropdown } from "./Dropdown";

interface Scene {
  rowsAbove: number;
  items: number;
  label: string;
  indent: number;
}

declare global {
  var setScene: (scene: Partial<Scene>) => void;
}

const Page = () => {
  const [scene, setScene] = useState<Scene>({ rowsAbove: 0, items: 2, label: "More of this menu", indent: 0 });
  globalThis.setScene = (next) => setScene((prev) => ({ ...prev, ...next }));
  return (
    <div style={{ height: "100vh", overflow: "hidden" }}>
      {Array.from({ length: scene.rowsAbove }, (_, idx) => (
        <div key={idx} style={{ height: 40 }}>
          row
        </div>
      ))}
      <div style={{ marginLeft: scene.indent, textAlign: "left" }}>
        <DefaultDropdown
          align="start"
          trigger={
            <button type="button" id="trigger" style={{ height: 40 }}>
              {scene.label}
            </button>
          }
          content={Array.from({ length: scene.items }, (_, idx) => (
            <li key={idx} style={{ height: 30, width: 200 }}>
              item
            </li>
          ))}
        />
      </div>
    </div>
  );
};

document.body.style.margin = "0";
createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
