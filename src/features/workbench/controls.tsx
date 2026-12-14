/** Purpose: Shares compact controls, feedback and keyboard-operable dividers across the Studio workbench. */

import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { Braces, Check, CircleAlert, Info, Search, X } from "lucide-react";

export function SearchField({ label, value, onChange, shortcut }: {
  label: string; value: string; onChange: (value: string) => void; shortcut?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  function clear() { onChange(""); input.current?.focus(); }
  return <div className="dp-search" role="search" aria-label={label}><Search size={14} aria-hidden="true" />
    <input ref={input} type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape" && value) { event.preventDefault(); event.stopPropagation(); clear(); } }} />
    {shortcut && !value && <kbd>{shortcut}</kbd>}
    {value && <Button variant="quiet" title="Clear search" aria-label={`Clear ${label.toLowerCase()} search`} onClick={clear}><X size={14} /></Button>}
  </div>;
}

export function SearchMatch({ text, query, truncate }: { text: string; query: string; truncate?: boolean }) {
  const needle = query.trim().toLowerCase();
  const normalized = text.toLowerCase();
  const parts: ReactNode[] = [];
  let start = 0;
  for (let index = needle ? normalized.indexOf(needle) : -1; index >= 0; index = normalized.indexOf(needle, start)) {
    parts.push(text.slice(start, index), <mark key={index}>{text.slice(index, index + needle.length)}</mark>);
    start = index + needle.length;
  }
  parts.push(text.slice(start));
  return <span className={truncate ? "min-w-0 truncate" : undefined}>{parts}</span>;
}

export function ActionButton({ reason, onClick, ...props }: ComponentProps<typeof Button> & { reason?: string }) {
  const id = useId();
  return <><Button {...props} aria-disabled={reason ? true : undefined} aria-describedby={reason ? id : props["aria-describedby"]}
    title={reason ?? props.title} onClick={(event) => {
      if (reason) { event.preventDefault(); return; }
      onClick?.(event);
    }} />{reason && <span id={id} className="sr-only">{reason}</span>}</>;
}

export type NameInput = { value: string; change: (value: string) => void };
export type NameEditor = { input: NameInput; commit: (name: string, restoreFocus?: boolean) => void; cancel: (restoreFocus: boolean) => void; pending?: boolean };

export function InlineName({ label, input: draft, commit, cancel, pending, placeholder = "Enter name", finishOnOutside = false, createRow = false }: NameEditor & { label: string; placeholder?: string; finishOnOutside?: boolean; createRow?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const [invalid, setInvalid] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const outsideHandled = useRef(false);
  const pointerDown = useRef(false);
  function finishOutside() {
    if (!finishOnOutside || pending || outsideHandled.current) return;
    outsideHandled.current = true;
    const name = input.current?.value.trim();
    if (name) commit(name, false);
    else cancel(false);
  }
  const finishOutsideClick = useEffectEvent(finishOutside);
  useEffect(() => {
    if (!finishOnOutside) return;
    function beginPointer() { pointerDown.current = true; }
    function endPointer() { pointerDown.current = false; }
    function outside(event: MouseEvent) {
      pointerDown.current = false;
      if (event.target instanceof Node && form.current && !form.current.contains(event.target)) finishOutsideClick();
    }
    // Defer pointer-triggered completion until click so removing the naming row
    // cannot shift the tree between pointerdown and pointerup.
    document.addEventListener("pointerdown", beginPointer, true);
    document.addEventListener("pointerup", endPointer, true);
    document.addEventListener("pointercancel", endPointer, true);
    document.addEventListener("click", outside, true);
    return () => {
      document.removeEventListener("pointerdown", beginPointer, true);
      document.removeEventListener("pointerup", endPointer, true);
      document.removeEventListener("pointercancel", endPointer, true);
      document.removeEventListener("click", outside, true);
    };
  }, [finishOnOutside]);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return <form ref={form} className="dp-inline-name" data-explorer-create={createRow || undefined} noValidate onFocus={() => { outsideHandled.current = false; }}
    onBlur={(event) => {
      // A keyboard focus change out of the entire form commits/cancels; moving to its buttons does not.
      if (finishOnOutside && !pointerDown.current && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) finishOutside();
    }} onSubmit={(event) => {
    event.preventDefault();
    if (pending || outsideHandled.current) return;
    const field = input.current;
    const name = field?.value.trim();
    if (!name) {
      setInvalid(true);
      field?.setCustomValidity("Enter a name to continue.");
      field?.focus();
      field?.reportValidity();
      return;
    }
    commit(name);
  }}>
    <input ref={input} aria-label={label} placeholder={placeholder} aria-describedby={hint} aria-invalid={invalid || undefined}
      value={draft.value} readOnly={pending} maxLength={100} spellCheck={false} enterKeyHint="done" autoComplete="off"
      onChange={(event) => { outsideHandled.current = false; event.currentTarget.setCustomValidity(""); setInvalid(false); draft.change(event.currentTarget.value); }} onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!pending) cancel(true); }
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.form?.requestSubmit();
        }
      }} />
    <span className="dp-inline-tools">
      {!finishOnOutside && <Button type="submit" variant="quiet" aria-label="Confirm name" aria-busy={pending || undefined} disabled={pending}><Check size={14} /></Button>}
      <Button type="button" variant="quiet" aria-label="Cancel naming" disabled={pending} onClick={() => cancel(true)}><X size={14} /></Button>
    </span>
    <span id={hint} className="sr-only">{invalid ? "Enter a name to continue. " : ""}Press Enter to confirm or Escape to cancel.</span>
  </form>;
}

export function Divider({ axis, label, value, min, max, onChange, reset }: {
  axis: "x" | "y"; label: string; value: number; min: number; max: number; onChange: (value: number) => void; reset?: () => void;
}) {
  const drag = useRef<{ origin: number; value: number; scale: number } | null>(null);
  const hint = useId();
  const update = (next: number) => onChange(Math.round(Math.max(min, Math.min(max, next))));
  return <div className={`dp-divider dp-divider-${axis}`} role="separator" tabIndex={0} aria-label={label}
    aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
    aria-describedby={reset ? hint : undefined}
    onDoubleClick={reset}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      const size = event.currentTarget.parentElement?.getBoundingClientRect();
      drag.current = { origin: axis === "x" ? event.clientX : event.clientY, value, scale: axis === "x" ? 1 : 100 / (size?.height || 1) };
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const start = drag.current;
      if (start) update(start.value + ((axis === "x" ? event.clientX : event.clientY) - start.origin) * start.scale);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={(event) => {
      if (event.key === "Enter" && reset) { event.preventDefault(); reset(); return; }
      const arrows = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
      const step = axis === "x" ? 12 : 3;
      const target = event.key === arrows[0] ? value - step : event.key === arrows[1] ? value + step
        : event.key === "Home" ? min : event.key === "End" ? max : null;
      if (target === null) return;
      event.preventDefault();
      update(target);
    }}><span aria-hidden="true" />{reset && <small id={hint} className="sr-only">Use arrow keys to resize. Press Enter or double-click to reset.</small>}</div>;
}

export function Dialog({ title, description, close, children, locked = false, restoreFocus = false }: {
  title: string; description?: string; close: () => void; children: ReactNode; locked?: boolean; restoreFocus?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      dialog?.close();
      if (restoreFocus && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [restoreFocus]);
  return <dialog ref={ref} className="dp-dialog" aria-labelledby={id} aria-describedby={description ? `${id}-description` : undefined}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="dp-dialog-inner">
      <header><h2 id={id}>{title}</h2><Button variant="quiet" aria-label="Close dialog" onClick={close} disabled={locked || undefined}><X size={16} /></Button></header>
      {description && <p id={`${id}-description`}>{description}</p>}
      {children}
    </div>
  </dialog>;
}

export function Blank({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="dp-blank"><span className="dp-blank-icon"><Braces size={18} /></span><strong>{title}</strong><p>{children}</p>{action}</div>;
}

export type Notify = (text: string, tone?: "success" | "error" | "info", undo?: () => void) => void;

export function Toast({ text, tone = "success", undo, dismiss, pause, resume }: {
  text: string; tone?: "success" | "error" | "info"; undo?: () => void; dismiss: () => void;
  pause: (source: "pointer" | "focus") => void; resume: (source: "pointer" | "focus") => void;
}) {
  const Icon = tone === "error" ? CircleAlert : tone === "info" ? Info : Check;
  return <div className="dp-toast" data-tone={tone} onPointerEnter={() => pause("pointer")} onPointerLeave={() => resume("pointer")} onFocus={() => pause("focus")}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) resume("focus"); }}>
    <Icon size={16} aria-hidden="true" /><span role={tone === "error" ? "alert" : "status"}>{text}</span>
    {undo && <Button onClick={() => { dismiss(); undo(); }}>Undo</Button>}
    <Button variant="quiet" aria-label="Dismiss notification" onClick={dismiss}><X size={15} /></Button>
  </div>;
}
