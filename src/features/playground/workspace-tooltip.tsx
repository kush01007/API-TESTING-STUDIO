/** Purpose: Shows compact keyboard and pointer hints outside scrollable workspace panels. */

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

export const TOOLTIP_DELAY_MS = 380;

export function tooltipPosition(anchor: DOMRect, width: number, height: number, viewportWidth: number, viewportHeight: number) {
  const edge = 8;
  const gap = 7;
  const left = Math.min(Math.max(edge, anchor.left + (anchor.width - width) / 2), Math.max(edge, viewportWidth - width - edge));
  const preferredTop = anchor.bottom + gap + height <= viewportHeight - edge ? anchor.bottom + gap : anchor.top - height - gap;
  return { left, top: Math.max(edge, Math.min(preferredTop, viewportHeight - height - edge)) };
}

export function WorkspaceTooltip({ anchor, text, id, whenTruncated = false }: {
  anchor: RefObject<HTMLElement | null>; text?: string; id: string; whenTruncated?: boolean;
}) {
  const [visible, show] = useState<{ container: Element; text: string } | null>(null);
  const tip = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const label = anchor.current;
    if (!label || !text) return;
    const target = whenTruncated ? label.closest("button") ?? label : label;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hovering = false;
    let focused = target.matches(":focus-visible");
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (target.getClientRects().length && (!whenTruncated || label.scrollWidth > label.clientWidth)) {
          show({ container: target.closest("dialog[open]") ?? document.body, text });
        }
      }, TOOLTIP_DELAY_MS);
    };
    const hide = () => { clearTimeout(timer); show(null); };
    const enter = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      hovering = true;
      schedule();
    };
    const leave = () => { hovering = false; if (!focused) hide(); };
    const focus = () => {
      focused = target.matches(":focus-visible");
      if (focused) schedule();
    };
    const blur = () => { focused = false; if (!hovering) hide(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    if (focused) schedule();
    target.addEventListener("pointerenter", enter);
    target.addEventListener("pointerleave", leave);
    target.addEventListener("focus", focus);
    target.addEventListener("blur", blur);
    target.addEventListener("click", hide);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(timer);
      target.removeEventListener("pointerenter", enter);
      target.removeEventListener("pointerleave", leave);
      target.removeEventListener("focus", focus);
      target.removeEventListener("blur", blur);
      target.removeEventListener("click", hide);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [anchor, text, whenTruncated]);

  useLayoutEffect(() => {
    if (!visible || !tip.current || !anchor.current) return;
    const { left, top } = tooltipPosition(anchor.current.getBoundingClientRect(), tip.current.offsetWidth, tip.current.offsetHeight, window.innerWidth, window.innerHeight);
    Object.assign(tip.current.style, { top: `${top}px`, left: `${left}px`, visibility: "visible" });
  }, [anchor, visible, text]);

  return visible && text && visible.text === text ? createPortal(
    <span id={id} ref={tip} role="tooltip" className="studio-tooltip invisible fixed">{text}</span>,
    visible.container,
  ) : null;
}

export function OverflowLabel({ text }: { text: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const id = useId();
  return <><span ref={anchor} className="min-w-0 truncate">{text}</span>
    <WorkspaceTooltip anchor={anchor} id={id} text={text} whenTruncated /></>;
}
