import { CodeText } from "./CodeText";

export const Description = ({ children }: { children: React.ReactNode }) => (
  <div className="space-y-2 text-base leading-[1.75] font-normal text-foreground/85">
    <CodeText>{children}</CodeText>
  </div>
);
