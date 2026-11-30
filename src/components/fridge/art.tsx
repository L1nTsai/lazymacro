import type { ReactNode } from "react";
import type { Shape } from "@/lib/fridge/types";

/** Line drawings in the text color. Color is only for things that fill in. */
const ART: Record<Shape, ReactNode> = {
  carton: <path d="M10 15 15 8h10l5 7v26H10zM10 15h20M15 8V5h10v3M20 15v-3M14 24h12v9H14z" />,
  bottle: <path d="M17 4h6v8l4 6v22a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2V18l4-6zM17 8h6M13 24h14M13 33h14" />,
  jar: <path d="M12 10h16v6H12zM11 16h18l2 4v20a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V20zM13 25h14v10H13z" />,
  eggs: <path d="M4 30h32l-3 11H7zM6 30c0-7 2-11 5-11s5 4 5 11M15 30c0-7 2-11 5-11s5 4 5 11M24 30c0-7 2-11 5-11s5 4 5 11" />,
  tub: <path d="M7 19h26v5H7zM9 24h22l-3 18H12zM12 30h16" />,
  produce: <path d="M20 18c-3-3-12-3-12 9 0 8 5 15 9 15 1 0 2-1 3-1s2 1 3 1c4 0 9-7 9-15 0-12-9-12-12-9zM20 18c0-5 1-8 4-10M23 13c3 0 6-2 6-5-3 0-6 2-6 5z" />,
  meat: <path d="M5 24h30l-3 17H8zM10 24c0-6 4-10 10-10 7 0 11 4 10 10M15 22a5 3 0 0 1 9-2M8 35h24" />,
  box: <path d="M9 10h18v32H9zM27 10l5 4v24l-5 4M9 10l5-4h18v8M13 19h10M13 25h10M13 30h6" />,
  can: <path d="M10 15c0-2 4-3 10-3s10 1 10 3-4 3-10 3-10-1-10-3zM10 15v24c0 2 4 3 10 3s10-1 10-3V15M10 23c2 2 6 2 10 2s8 0 10-2M10 34c2 2 6 2 10 2s8 0 10-2" />,
  bag: <path d="M12 14h16l4 28H8zM12 14l-2-7 5 3 5-3 5 3 5-3-2 7M15 25h10M15 31h10" />,
};

export function ItemArt({ shape, className = "" }: { shape: Shape; className?: string }) {
  return (
    <svg viewBox="0 0 40 46" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {ART[shape]}
    </svg>
  );
}
