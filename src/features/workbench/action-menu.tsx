/** Purpose: Renders grouped action menus and their supported shortcut hints. */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";
import { WorkspaceTooltip } from "@/features/playground/workspace-tooltip";

type MenuEntry = {
  id?: string; label: string; icon?: ReactNode; danger?: boolean; separator?: boolean; shortcut?: string; current?: boolean; reason?: string;
};
export type MenuAction = MenuEntry & { run: () => void; disabled?: boolean };
type UnavailableMenuAction = MenuEntry & { disabled: true; run?: undefined; status?: string };

function menuPosition(trigger: HTMLButtonElement | null, count: number, separators: number) {
  if (!trigger?.getClientRects().length) return null;
  const box = trigger.getBoundingClientRect();
  if (box.bottom <= 0 || box.top >= innerHeight) return null;
  const width = Math.min(200, innerWidth - 16);
  const desired = Math.min(320, 8 + count * 28 + separators * 7);
  const below = innerHeight - box.bottom - 12;
  const above = below < desired && box.top > below + 12;
  const maxHeight = Math.min(desired, Math.max(0, above ? box.top - 12 : below));
  return { left: Math.max(8, Math.min(box.right - width, innerWidth - width - 8)),
    top: above ? box.top - maxHeight - 4 : box.bottom + 4, width, maxHeight,
    container: trigger.closest("dialog[open]") ?? document.body };
}

export function ActionMenu({ label, actions, className = "", triggerText, icon, tooltipText = label, tabIndex }: {
  label: string; actions: readonly (MenuAction | UnavailableMenuAction)[]; className?: string; triggerText?: string; icon?: ReactNode;
  tooltipText?: string; tabIndex?: number;
}) {
  const id = useId();
  const tooltip = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initial = useRef(0);
  const [position, setPosition] = useState<ReturnType<typeof menuPosition>>(null);
  const open = position !== null && actions.length > 0;
  const count = actions.length;
  const separators = actions.filter(({ separator, danger }, index) => index > 0 && (separator || danger && !actions[index - 1].danger)).length;

  function show(last = false) {
    if (!actions.length) return;
    initial.current = last ? actions.length - 1 : Math.max(0, actions.findIndex(({ current }) => current));
    setPosition(menuPosition(trigger.current, count, separators));
  }

  function close(restoreFocus: boolean) {
    setPosition(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (count) return;
    const frame = requestAnimationFrame(() => setPosition(null));
    return () => cancelAnimationFrame(frame);
  }, [count]);

  useEffect(() => {
    if (!open) return;
    const panel = menu.current;
    const first = panel?.querySelectorAll("button")[initial.current];
    first?.focus({ preventScroll: true });
    if (panel && first) panel.scrollTop = Math.max(0, first.offsetTop + first.offsetHeight - panel.clientHeight);
    function outside(event: Event) {
      if (event.target instanceof Node && !panel?.contains(event.target) && !trigger.current?.contains(event.target)) setPosition(null);
    }
    function reposition(event: Event) {
      if (event.target instanceof Node && panel?.contains(event.target)) return;
      setPosition(menuPosition(trigger.current, count, separators));
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    const anchor = trigger.current;
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) setPosition(null);
    }) : undefined;
    if (anchor) observer?.observe(anchor);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      observer?.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, count, separators]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
      close(true);
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll("button") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const forward = actions.slice(index + 1).concat(actions.slice(0, index + 1));
    const match = event.key.length === 1 && event.key.trim() ? forward.findIndex(({ label }) => label.toLowerCase().startsWith(event.key.toLowerCase())) : -1;
    const offset = event.key === "ArrowDown" ? (index + 1) % items.length
      : event.key === "ArrowUp" ? (index + items.length - 1) % items.length
        : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : match >= 0 ? (index + 1 + match) % items.length : -1;
    if (offset < 0) return;
    event.preventDefault();
    items[offset]?.focus();
  }

  return <>
    <button ref={trigger} type="button" tabIndex={tabIndex} className={`studio-quiet ${className}`} aria-label={label} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-describedby={open ? undefined : tooltip} disabled={!actions.length}
      onClick={() => open ? close(false) : show()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); show(event.key === "ArrowUp"); }
      }}>
      {triggerText && <span>{triggerText}</span>}{icon ?? <Ellipsis size={16} aria-hidden="true" />}
    </button>
    <WorkspaceTooltip anchor={trigger} text={open ? undefined : tooltipText} id={tooltip} />
    {open && position && createPortal(<div ref={menu} id={id} role="menu" aria-label={label} className="studio-menu dp-action-menu"
      style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight }} onKeyDown={navigate}>
      {actions.map((entry, index) => {
        const { id, label, run, icon, danger, separator, shortcut, current, disabled, reason } = entry;
        return <div key={id ?? label}>
          {index > 0 && (separator || danger && !actions[index - 1].danger) && <div role="separator" />}
          <button type="button" tabIndex={-1} role="menuitem" aria-current={current || undefined} aria-keyshortcuts={shortcut} aria-disabled={disabled || undefined}
            aria-describedby={disabled && reason ? `${tooltip}-reason-${index}` : undefined} title={disabled ? reason : undefined}
            data-danger={danger || undefined} onClick={() => { if (!trigger.current?.getClientRects().length) { close(false); return; } if (!disabled && run) { close(true); run(); } }}>
            {icon}<span>{label}</span>{shortcut && <kbd aria-hidden="true">{shortcut.replaceAll("+", " ")}</kbd>}
            {"status" in entry && <small aria-hidden="true">{entry.status}</small>}
          </button>
          {disabled && reason && <span className="sr-only" id={`${tooltip}-reason-${index}`}>{reason}</span>}
        </div>;
      })}
    </div>, position.container)}
  </>;
}
