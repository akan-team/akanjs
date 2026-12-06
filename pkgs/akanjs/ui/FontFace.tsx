"use client";
import { getMountPath } from "akanjs/base";
import type { ReactFont } from "akanjs/client";
import { useEffect } from "react";
import { FontCss } from "./fontCss";

interface FontFaceProps {
  font: ReactFont;
}

export const FontFace = ({ font }: FontFaceProps) => {
  useEffect(() => {
    const written = FontCss.getRuntimeCss([font]);
    if (!written) return;
    //? Under a host's mount a root path is the host's: the server moves the document's own sheets, not this one.
    const mount = getMountPath();
    const fontText = mount ? written.replace(/url\((["']?)\/(?!\/)/g, `url($1${mount}/`) : written;
    const styleId = FontCss.getStyleId([font]);
    if (document.querySelector(`style[data-akan-fonts="${styleId}"]`)) return;

    const style = document.createElement("style");
    style.dataset.akanFonts = styleId;
    style.appendChild(document.createTextNode(fontText));
    document.head.appendChild(style);
    return () => {
      document.head.removeChild(style);
    };
  }, [font]);
  return null;
};
