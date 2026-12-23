/** Each tab's main button, shown beside the Library's name. */
import { createContext, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";

export const HeadSlot = createContext<HTMLElement | null>(null);
export function LibHead({ children }: { children?: ReactNode }) {
  const slot = useContext(HeadSlot);
  return slot ? createPortal(children, slot) : <>{children}</>;
}
