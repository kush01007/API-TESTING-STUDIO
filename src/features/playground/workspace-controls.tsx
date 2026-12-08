/** Purpose: Provides accessible workspace controls, HTTP tags, and execution badges. */

import { Check, ChevronDown, ChevronRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HTTP_METHODS } from "./playground-config";

export function Button({ variant = "secondary", className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet";
}) {
  const style = { primary: "studio-primary", secondary: "studio-button", quiet: "studio-quiet" }[variant];
  return <button type={type} className={`${style} ${className}`} {...props} />;
}

export function MethodTag({ method }: { method: string }) {
  return <span data-method={method} className="studio-method shrink-0 font-mono text-xs font-semibold">{method}</span>;
}

interface Choice<T extends string> { value: T; label: string; content?: ReactNode }

function menuPosition(trigger: HTMLButtonElement | null, count: number) {
  if (!trigger?.getClientRects().length) return null;
  const box = trigger.getBoundingClientRect();
  if (box.bottom <= 0 || box.top >= window.innerHeight) return null;
  const width = Math.min(Math.max(box.width, 150), window.innerWidth - 16);
  const bottom = window.innerHeight - box.bottom - 9;
  const desiredHeight = Math.min(280, count * 34 + 10);
  const above = bottom < desiredHeight && box.top > bottom;
  const height = Math.min(desiredHeight, Math.max(0, above ? box.top - 9 : bottom));
  return { left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
    top: above ? box.top - height - 4 : box.bottom + 4, width, height };
}

export function Dropdown<T extends string>({ label, value, options, onChange, disabled, className = "", prefix }: {
  label: string; value: T; options: readonly Choice<T>[];
  onChange: (value: T) => void; disabled?: boolean; className?: string; prefix?: ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initial = useRef(0);
  const [position, setPosition] = useState<ReturnType<typeof menuPosition>>(null);
  const isOpen = position !== null;
  const selected = options.find((option) => option.value === value);

  function open(reverse = false) {
    initial.current = Math.max(0, options.findIndex((option) => option.value === value));
    if (!selected && reverse) initial.current = options.length - 1;
    setPosition(menuPosition(trigger.current, options.length));
  }

  function close(restoreFocus = false) {
    setPosition(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!isOpen) return;
    const activeMenu = menu.current;
    const initialItem = activeMenu?.querySelectorAll("button")[initial.current];
    initialItem?.focus({ preventScroll: true });
    if (activeMenu && initialItem) activeMenu.scrollTop = Math.max(0, initialItem.offsetTop - activeMenu.clientHeight + initialItem.offsetHeight);
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !activeMenu?.contains(event.target) && !trigger.current?.contains(event.target)) setPosition(null);
    }
    function moved(event: Event) {
      if (event.target instanceof Node && activeMenu?.contains(event.target)) return;
      setPosition(menuPosition(trigger.current, options.length));
    }
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", moved, true);
    };
  }, [isOpen, options.length]);

  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      close(true);
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll("button") ?? []);
    const index = items.findIndex((item) => item === document.activeElement);
    let next = -1;
    if (event.key === "ArrowDown") next = (index + 1) % items.length;
    else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key.length === 1 && event.key.trim()) {
      const character = event.key.toLowerCase();
      const offset = [...options.slice(index + 1), ...options.slice(0, index + 1)].findIndex((option) => option.label.toLowerCase().startsWith(character));
      if (offset >= 0) next = (index + 1 + offset) % items.length;
    }
    if (next >= 0) {
      event.preventDefault();
      items[next]?.focus();
    }
  }

  return <>
    <button type="button" ref={trigger} aria-label={`${label}: ${selected?.label ?? "Choose"}`} aria-haspopup="menu"
      aria-controls={position ? id : undefined} aria-expanded={position !== null} disabled={disabled || options.length === 0}
      className={`studio-control inline-flex cursor-pointer items-center gap-2 text-left enabled:hover:bg-hover ${className}`}
      onClick={() => position ? close() : open()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          open(event.key === "ArrowUp");
        }
      }}>
      {prefix}
      <span className="min-w-0 flex-1 truncate">{selected?.content ?? selected?.label ?? "Choose"}</span>
      <ChevronDown aria-hidden="true" size={14} className="shrink-0 text-muted" />
    </button>
    {position && createPortal(<div ref={menu} id={id} role="menu" aria-label={label}
      style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.height }}
      className="fixed z-50 overflow-auto rounded-md border border-control bg-raised p-1 text-foreground shadow-md"
      onKeyDown={handleMenuKey}>
      {options.map((option) => <button key={option.value} type="button" role="menuitemradio" aria-checked={option.value === value} tabIndex={-1} title={option.label}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded px-2 text-left text-[13px] hover:bg-hover focus:bg-hover aria-checked:font-semibold aria-checked:text-accent-ink"
        onClick={() => { onChange(option.value); close(true); }}
      ><span className="min-w-0 flex-1 truncate">{option.content ?? option.label}</span>
        {option.value === value && <Check aria-hidden="true" size={14} className="shrink-0 text-accent-ink" />}
      </button>)}
    </div>, document.body)}
  </>;
}

const methods = HTTP_METHODS.map((method) => ({ value: method, label: method, content: <MethodTag method={method} /> }));

export function MethodSelect({ value, onChange, className }: { value: string; onChange: (method: (typeof HTTP_METHODS)[number]) => void; className?: string }) {
  const selected = HTTP_METHODS.find((method) => method === value) ?? "GET";
  return <Dropdown label="HTTP method" value={selected} options={methods} onChange={onChange} className={className} />;
}

export function Tabs<T extends string>({ label, group, value, items, onChange }: {
  label: string; group: string; value: T; items: readonly (readonly [T, string])[]; onChange: (value: T) => void;
}) {
  return <div aria-label={label} role="tablist" className="flex min-w-0 flex-wrap items-center gap-x-4 px-3">
    {items.map(([id, name], index) => <button type="button" key={id} role="tab" id={`${group}-tab-${id}`}
      aria-controls={`${group}-panel-${id}`} aria-selected={value === id} tabIndex={value === id ? 0 : -1}
      className={`min-h-9 cursor-pointer border-b-2 px-0.5 text-[13px] font-medium ${value === id ? "border-accent text-accent-ink" : "border-transparent text-secondary hover:text-foreground"}`}
      onClick={() => onChange(id)} onKeyDown={(event) => {
        let target: number;
        switch (event.key) {
          case "ArrowRight": target = (index + 1) % items.length; break;
          case "ArrowLeft": target = (index + items.length - 1) % items.length; break;
          case "Home": target = 0; break;
          case "End": target = items.length - 1; break;
          default: return;
        }
        event.preventDefault();
        const id = items[target][0];
        onChange(id);
        document.getElementById(`${group}-tab-${id}`)?.focus();
      }}>{name}</button>)}
  </div>;
}

export function TabPanel({ group, id, active, children, className = "" }: {
  group: string; id: string; active: boolean; children: ReactNode; className?: string;
}) {
  return <div id={`${group}-panel-${id}`} role="tabpanel" aria-labelledby={`${group}-tab-${id}`} hidden={!active} className={`min-w-0 ${className}`}>{children}</div>;
}

export function SecretInput({ label, className = "", ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  const Icon = visible ? EyeOff : Eye;
  return <div className="min-w-0">
    <label htmlFor={id}>{label}</label>
    <div className="relative mt-1">
      <input {...props} id={id} type={visible ? "text" : "password"} spellCheck={false}
        autoCapitalize="none" autoComplete={props.autoComplete ?? "new-password"} className={`studio-control w-full pr-9 ${className}`} />
      <Button variant="quiet" title={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        className="absolute inset-y-0 right-0 px-2" onClick={() => setVisible((current) => !current)}>
        <Icon size={15} aria-hidden="true" />
      </Button>
    </div>
  </div>;
}

const tones = {
  positive: "bg-positive-bg text-positive", negative: "bg-negative-bg text-negative",
  warning: "bg-warning-bg text-warning", neutral: "bg-hover text-secondary",
};
export function StatusBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof tones }) {
  return <span className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

export function ExecutionBadge({ status }: { status: "PASS" | "FAIL" | "ERROR" | "SKIPPED" }) {
  return <StatusBadge tone={{ PASS: "positive", FAIL: "negative", ERROR: "warning", SKIPPED: "neutral" }[status] as keyof typeof tones}>{status}</StatusBadge>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="grid min-h-32 place-content-center px-3 py-6 text-center text-secondary">{children}</p>;
}

export function LoadingState({ children }: { children: ReactNode }) {
  return <span role="status" className="inline-flex items-center gap-2 text-secondary"><LoaderCircle size={15} aria-hidden="true" className="motion-safe:animate-spin" />{children}</span>;
}

export function ResultDetails({ label, children }: { label: string; children: ReactNode }) {
  return <details className="group mt-1 min-w-0">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded py-1 text-xs font-medium text-accent-ink">
      <ChevronRight aria-hidden="true" size={14} className="group-open:rotate-90" />{label}
    </summary>
    <div className="mt-1 min-w-0">{children}</div>
  </details>;
}

export function ConfirmButton({ children, title, description, onConfirm, disabled }: {
  children: string; title: string; description: string; onConfirm: () => void; disabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return <>
    <Button variant="quiet" disabled={disabled} onClick={() => dialog.current?.showModal()}>{children}</Button>
    <dialog ref={dialog} aria-labelledby={id} className="fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-sm rounded-lg border border-control bg-raised p-4 text-foreground shadow-lg backdrop:bg-black/45">
      <h3 id={id} className="text-base font-semibold">{title}</h3>
      <p className="mt-2 text-secondary">{description}</p>
      <form method="dialog" className="mt-4 flex justify-end gap-2">
        <Button type="submit" autoFocus>Cancel</Button>
        <Button type="submit" variant="primary" onClick={onConfirm}>{children}</Button>
      </form>
    </dialog>
  </>;
}
