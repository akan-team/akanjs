"use client";
import { usePage } from "akanjs/client";
import { useState } from "react";
import { AiOutlineCheck, AiOutlineCopy } from "react-icons/ai";

import { buttonRecipe } from "./Button";
import { Tooltip } from "./Tooltip";
import { useUiRecipe } from "./UiOverride";
import { useCopyText } from "./useCopyText";

interface ObjectIdProps {
  id: string;
}

export const ObjectId = ({ id }: ObjectIdProps) => {
  const { l } = usePage();
  const copyText = useCopyText();
  const [isCopied, setIsCopied] = useState(false);
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const shortenedId = `${id.substring(0, 4)}...${id.substring(id.length - 5)}`;
  const handleCopyClick = async () => {
    if (!(await copyText(id))) return;
    setIsCopied(true);
    setTimeout(() => {
      setIsCopied(false);
    }, 2000);
  };
  return (
    <div className="flex items-center gap-2">
      <Tooltip content={id} variant="primary">
        <div className="text-xs font-semibold">{shortenedId}</div>
      </Tooltip>
      <button
        type="button"
        aria-label={l("base.copy")}
        className={recipe({ variant: "ghost", size: "icon" }, "size-6 rounded-full")}
        onClick={() => void handleCopyClick()}
      >
        {isCopied ? <AiOutlineCheck /> : <AiOutlineCopy />}
      </button>
    </div>
  );
};
