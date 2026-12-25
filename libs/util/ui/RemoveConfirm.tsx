"use client";
import { cn } from "akanjs/client";
import { Button, Modal } from "akanjs/ui";
import { type ReactNode, useState } from "react";
import { refusalOf } from "../webkit/refusalOf";
import { inputRecipe } from "./Recipe";

interface RemoveConfirmProps {
  className?: string;
  trigger: ReactNode;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: ReactNode;
  typeName?: { name: string; label: ReactNode; placeholder: string };
  onConfirm: () => Promise<unknown>;
  onDone?: () => void;
}
export const RemoveConfirm = ({
  className,
  trigger,
  title,
  description,
  confirmLabel,
  typeName,
  onConfirm,
  onDone,
}: RemoveConfirmProps) => {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const isArmed = !typeName || typed.trim() === typeName.name;
  return (
    <>
      <div
        className={cn("contents", className)}
        onClick={(e) => {
          e.stopPropagation();
          setTyped("");
          setRefusal(null);
          setOpen(true);
        }}
      >
        {trigger}
      </div>
      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        title={<span className="text-lg font-semibold">{title}</span>}
        bodyClassName="border-destructive"
        action={
          <Button
            variant="destructive"
            className="w-full"
            disabled={!isArmed}
            onClick={async () => {
              setRefusal(null);
              try {
                return await onConfirm();
              } catch (error) {
                setRefusal(await refusalOf(error));
                throw error;
              }
            }}
            onSuccess={() => {
              setOpen(false);
              onDone?.();
            }}
          >
            {confirmLabel}
          </Button>
        }
      >
        <div className="flex flex-col gap-5 pb-1">
          <div className="text-sm leading-6 text-muted-foreground">{description}</div>
          {typeName ? (
            <label className="flex flex-col gap-2 text-sm font-medium">
              {typeName.label}
              <input
                className={inputRecipe({}, "h-11 font-normal text-base")}
                placeholder={typeName.placeholder}
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
              />
            </label>
          ) : null}
          {refusal ? (
            <p role="alert" className="rounded-box bg-destructive/10 p-3 text-sm leading-6 text-destructive">
              {refusal}
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
};
