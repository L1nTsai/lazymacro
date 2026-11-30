import type { ReactNode } from "react";

/** A window's heading, leaving room for the close button in the corner. */
export function WindowTitle({ children }: { children: ReactNode }) {
  return <h2 className="flex min-h-15 shrink-0 items-center py-2 pr-14 pl-4 text-lg font-semibold tracking-tight">{children}</h2>;
}
