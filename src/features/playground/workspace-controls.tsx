/** Purpose: Provides accessible workspace controls, HTTP tags, and execution badges. */

import { Check, ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HTTP_METHODS } from "./playground-config";
import { WorkspaceTooltip } from "./workspace-tooltip";

export function Button({ variant = "secondary", className = "", type = "button", title, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "outline" | "quiet" | "danger";
}) {
  const style = { primary: "studio-primary", secondary: "studio-button", outline: "studio-outline", quiet: "studio-quiet", danger: "studio-danger" }[variant];
  const anchor = useRef<HTMLButtonElement>(null);
  const tipId = useId();
  return <><button ref={anchor} type={type} className={`${style} ${className}`} {...props}
    aria-describedby={[props["aria-describedby"], title && tipId].filter(Boolean).join(" ") || undefined} />
    {title && <WorkspaceTooltip anchor={anchor} id={tipId} text={title} />}</>;
}

export function MethodTag({ method }: { method: string }) {
  return <span data-method={method} className="studio-method shrink-0 font-mono text-xs font-semibold">{method}</span>;
}

interface Choice<T extends string> { value: T; label: string; content?: ReactNode; danger?: boolean; disabled?: boolean; reason?: string }

function menuPosition(trigger: HTMLButtonElement | null, count: number, alignRight: boolean) {
  if (!trigger?.getClientRects().length) return null;
  const box = trigger.getBoundingClientRect();
  if (box.bottom <= 0 || box.top >= window.innerHeight) return null;
  const width = Math.min(Math.max(box.width, alignRight ? 176 : 150), window.innerWidth - 16);
  const bottom = window.innerHeight - box.bottom - 9;
  const desiredHeight = Math.min(280, count * 34 + 10);
  const above = bottom < desiredHeight && box.top > bottom;
  const height = Math.min(desiredHeight, Math.max(0, above ? box.top - 9 : bottom));
  return { left: Math.max(8, Math.min(alignRight ? box.right - width : box.left, window.innerWidth - width - 8)),
    top: above ? box.top - height - 4 : box.bottom + 4, width, height, container: trigger.closest("dialog[open]") ?? document.body };
}

function Menu<T extends string>({ label, value, options, onChange, disabled, className = "", prefix, action = false, triggerText }: {
  label: string; value: T; options: readonly Choice<T>[];
  onChange: (value: T) => void; disabled?: boolean; className?: string; prefix?: ReactNode; action?: boolean; triggerText?: string;
}) {
  const id = useId();
  const tipId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initial = useRef(0);
  const [position, setPosition] = useState<ReturnType<typeof menuPosition>>(null);
  const unavailable = Boolean(disabled || options.length === 0);
  const isOpen = position !== null && !unavailable;
  const selected = options.find((option) => option.value === value);

  function open(reverse = false) {
    if (unavailable) return;
    initial.current = Math.max(0, options.findIndex((option) => option.value === value));
    if (!selected && reverse) initial.current = options.length - 1;
    setPosition(menuPosition(trigger.current, options.length, action));
  }

  function close(restoreFocus = false) {
    setPosition(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!unavailable) return;
    const frame = requestAnimationFrame(() => setPosition(null));
    return () => cancelAnimationFrame(frame);
  }, [unavailable]);

  useEffect(() => {
    if (!isOpen) return;
    const activeMenu = menu.current;
    const initialItem = activeMenu?.querySelectorAll("button")[initial.current];
    initialItem?.focus({ preventScroll: true });
    if (activeMenu && initialItem) activeMenu.scrollTop = Math.max(0, initialItem.offsetTop - activeMenu.clientHeight + initialItem.offsetHeight);
    function outside(event: Event) {
      if (event.target instanceof Node && !activeMenu?.contains(event.target) && !trigger.current?.contains(event.target)) setPosition(null);
    }
    function moved(event: Event) {
      if (event.target instanceof Node && activeMenu?.contains(event.target)) return;
      setPosition(menuPosition(trigger.current, options.length, action));
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    // Kept-mounted tool panes may become hidden without a scroll or resize event.
    const anchor = trigger.current;
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) setPosition(null);
    }) : undefined;
    if (anchor) observer?.observe(anchor);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      observer?.disconnect();
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", moved, true);
    };
  }, [isOpen, options.length, action]);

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
    <button type="button" ref={trigger} aria-label={action ? label : `${label}: ${selected?.label ?? "Choose"}`} aria-haspopup="menu"
      aria-describedby={isOpen ? undefined : tipId}
      aria-controls={isOpen ? id : undefined} aria-expanded={isOpen} disabled={unavailable}
      className={`${action ? "studio-quiet" : "studio-control inline-flex cursor-pointer items-center gap-2 text-left enabled:hover:bg-hover"} ${className}`}
      onClick={() => isOpen ? close() : open()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          open(event.key === "ArrowUp");
        }
      }}>
      {action ? <>{triggerText && <span>{triggerText}</span>}<Ellipsis size={16} aria-hidden="true" /></> : <>
        {prefix}<span className="min-w-0 flex-1 truncate">{selected?.content ?? selected?.label ?? "Choose"}</span>
        <ChevronDown aria-hidden="true" size={14} className="shrink-0 text-muted" />
      </>}
    </button>
    <WorkspaceTooltip anchor={trigger} text={isOpen || disabled ? undefined : action || !selected ? label : selected.label} id={tipId} />
    {isOpen && position && createPortal(<div ref={menu} id={id} role="menu" aria-label={label}
      style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.height }}
      className="studio-menu fixed z-50 overflow-auto"
      onKeyDown={handleMenuKey}>
      {options.map((option) => <button key={option.value} type="button" role={action ? "menuitem" : "menuitemradio"}
        aria-checked={action ? undefined : option.value === value} aria-disabled={option.disabled || undefined}
        aria-describedby={option.reason ? `${id}-reason-${option.value}` : undefined} title={option.reason} tabIndex={-1}
        className={`flex min-h-8 w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left text-[13px] hover:bg-hover focus:bg-hover aria-checked:font-semibold aria-checked:text-accent-ink aria-disabled:cursor-not-allowed aria-disabled:text-muted ${option.danger ? "text-negative" : ""}`}
        onClick={() => { if (unavailable || !trigger.current?.getClientRects().length) { close(); return; } if (option.disabled) return; onChange(option.value); close(true); }}
      ><span className="min-w-0 flex-1 wrap-anywhere">{option.content ?? option.label}</span>
        {!action && option.value === value && <Check aria-hidden="true" size={14} className="shrink-0 text-accent-ink" />}
        {option.reason && <span id={`${id}-reason-${option.value}`} className="sr-only">{option.reason}</span>}
      </button>)}
    </div>, position.container)}
  </>;
}

export function Dropdown<T extends string>(props: {
  label: string; value: T; options: readonly Choice<T>[]; onChange: (value: T) => void; disabled?: boolean; className?: string; prefix?: ReactNode;
}) { return <Menu {...props} />; }

export type MenuAction = { label: string; run: () => void; danger?: boolean };

export function ActionMenu({ label, actions, className, triggerText }: { label: string; actions: readonly MenuAction[]; className?: string; triggerText?: string }) {
  return <Menu action label={label} value="" className={className} triggerText={triggerText}
    options={actions.map(({ label, danger }) => ({ value: label, label, danger }))}
    onChange={(selected) => actions.find(({ label }) => label === selected)?.run()} />;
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

export function ExecutionBadge({ status }: { status: "PASS" | "FAIL" | "ERROR" | "SKIPPED" | "CANCELLED" }) {
  return <StatusBadge tone={{ PASS: "positive", FAIL: "negative", ERROR: "warning", SKIPPED: "neutral", CANCELLED: "neutral" }[status] as keyof typeof tones}>{status}</StatusBadge>;
}

export function EmptyState({ children, title, icon, action, compact }: {
  children?: ReactNode; title?: string; icon?: ReactNode; action?: ReactNode; compact?: boolean;
}) {
  return <div className={`grid min-w-0 justify-items-center gap-2 text-center ${compact ? "px-2 py-4" : "min-h-32 content-center px-4 py-8"}`}>
    {icon && <span aria-hidden="true" className="text-muted">{icon}</span>}
    {title && <p className="font-semibold text-foreground">{title}</p>}
    {children && <p className="max-w-md text-secondary">{children}</p>}
    {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>;
}

export const SuccessFeedback = createContext<((text: string) => void) | undefined>(undefined);

export function Notice({ tone = "info", children, action }: { tone?: "info" | "success" | "error"; children: ReactNode; action?: ReactNode }) {
  const notify = useContext(SuccessFeedback);
  const message = tone === "success" && !action && typeof children === "string" ? children : "";
  useEffect(() => { if (message) notify?.(message); }, [message, notify]);
  if (message && notify) return null;
  const color = { info: "border-line bg-panel text-secondary", success: "border-line bg-positive-bg text-positive", error: "border-line bg-negative-bg text-negative" }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={`flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${color}`}>
    <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>{action}
  </div>;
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
    <dialog ref={dialog} aria-labelledby={id} className="studio-dialog max-w-sm">
      <h3 id={id} className="text-base font-semibold">{title}</h3>
      <p className="mt-2 text-secondary">{description}</p>
      <form method="dialog" className="mt-4 flex justify-end gap-2">
        <Button type="submit" autoFocus>Cancel</Button>
        <Button type="submit" variant="danger" onClick={onConfirm}>{children}</Button>
      </form>
    </dialog>
  </>;
}
