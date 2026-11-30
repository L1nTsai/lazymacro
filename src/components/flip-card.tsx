"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

const TIMING = { duration: 500, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Places the window over the card, turned away so the card's face shows. */
function onCard(card: DOMRect, panel: { left: number; top: number; width: number; height: number }) {
  const x = card.left + card.width / 2 - (panel.left + panel.width / 2);
  const y = card.top + card.height / 2 - (panel.top + panel.height / 2);
  return `translate(${x}px, ${y}px) perspective(1600px) rotateY(-180deg) scale(${card.width / panel.width}, ${card.height / panel.height})`;
}
const AT_REST = "translate(0px, 0px) perspective(1600px) rotateY(0deg) scale(1, 1)";

/** Shows one side until the window is edge on, halfway round, then hides it, or the reverse. */
const side = (before: number, after: number) => [
  { opacity: before, offset: 0 },
  { opacity: before, offset: 0.5 },
  { opacity: after, offset: 0.5 },
  { opacity: after, offset: 1 },
];

/** A card that flips over into a window on top of the page. */
export function FlipCard({
  label,
  openLabel,
  className = "",
  cardClassName,
  window: content,
  children,
}: {
  /** Names the window. */
  label: string;
  /** Names the button that opens it. */
  openLabel: string;
  className?: string;
  cardClassName: string;
  window: ReactNode;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <div className={`relative ${className}`}>
      {/* The card leaves its place while its window is open. */}
      <div ref={card} className={`${cardClassName} ${open ? "invisible" : ""}`}>
        {children}
      </div>
      {/* Laid over the card, so the card's bars and day blocks keep their own labels. */}
      <button type="button" aria-label={openLabel} aria-haspopup="dialog" onClick={() => setOpen(true)} className="absolute inset-0 rounded-lg" />
      {open ? (
        <FlipWindow label={label} card={card} onClosed={() => setOpen(false)}>
          {content}
        </FlipWindow>
      ) : null}
    </div>
  );
}

function FlipWindow({
  label,
  card,
  onClosed,
  children,
}: {
  label: string;
  card: RefObject<HTMLDivElement | null>;
  onClosed: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  /** Copies the card onto the back of the window, at the size the card really is. */
  const dressFace = () => {
    const source = card.current!;
    const from = source.getBoundingClientRect();
    const to = { left: panel.current!.offsetLeft, top: panel.current!.offsetTop, width: panel.current!.offsetWidth, height: panel.current!.offsetHeight };
    const copy = source.cloneNode(true) as HTMLElement;
    copy.classList.remove("invisible");
    Object.assign(copy.style, {
      position: "absolute",
      width: `${from.width}px`,
      height: `${from.height}px`,
      left: `${(to.width - from.width) / 2}px`,
      top: `${(to.height - from.height) / 2}px`,
      // Undoes the shrinking of the window, so the card isn't stretched.
      transform: `scale(${to.width / from.width}, ${to.height / from.height})`,
      margin: "0",
    });
    face.current!.replaceChildren(copy);
    return onCard(from, to);
  };

  /**
   * Turns the window over. The sides swap by hand because Safari draws parts of a
   * hidden back. The easing applies to the whole turn, so halfway is edge on.
   */
  const turn = (start: string, end: string, opening: boolean) => {
    const options: KeyframeAnimationOptions = { ...TIMING, fill: opening ? "none" : "forwards" };
    panel.current!.dataset.flipping = "true";
    const animations = [
      content.current!.animate(side(opening ? 0 : 1, opening ? 1 : 0), options),
      face.current!.animate(side(opening ? 1 : 0, opening ? 0 : 1), options),
      panel.current!.animate([{ transform: start }, { transform: end }], options),
    ];
    return { animations, flip: animations[2] };
  };

  useLayoutEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    element.focus();
    if (reducedMotion()) return;
    const flipper = panel.current!;
    const { animations, flip } = turn(dressFace(), AT_REST, true);
    flip.onfinish = () => delete flipper.dataset.flipping;
    return () => animations.forEach((animation) => animation.cancel());
    // Runs once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    const done = () => {
      dialog.current?.close();
      onClosed();
    };
    if (reducedMotion()) return done();
    const end = dressFace();
    dialog.current!.dataset.closing = "true";
    turn(AT_REST, end, false).flip.onfinish = done;
  };

  return (
    <dialog
      ref={dialog}
      aria-label={label}
      tabIndex={-1}
      className="flip-window"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // Browsers close the window themselves if Escape is pressed twice.
      onClose={onClosed}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div ref={panel} className="flip-panel">
        <div ref={content} className="flip-content">
          <button type="button" aria-label="Close" onClick={close} className="absolute top-2 right-2 z-10 flex size-11 items-center justify-center">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d="m5 5 10 10M15 5 5 15" />
            </svg>
          </button>
          {children}
        </div>
        <div ref={face} aria-hidden="true" inert className="flip-face" />
      </div>
    </dialog>
  );
}
