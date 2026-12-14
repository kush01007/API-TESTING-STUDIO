/** Purpose: Edits JSON and displays redacted code with consistent formatting and copy controls. */

import { defaultKeymap, history, historyField, historyKeymap } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers, placeholder as editorPlaceholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { Check, Copy, ListTree } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "./workspace-controls";
import { createClipboardFeedback, type ClipboardFeedback } from "./clipboard-feedback";
import styles from "./workspace-code.module.css";

const tokens = {
  property: "var(--studio-info)", string: "var(--studio-positive)",
  number: "var(--studio-warning)", literal: "var(--studio-purple)",
};
const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: tokens.property },
  { tag: tags.string, color: tokens.string },
  { tag: tags.number, color: tokens.number },
  { tag: [tags.bool, tags.null], color: tokens.literal },
  { tag: tags.punctuation, color: "var(--studio-secondary)" },
]);
const editorStyle = EditorView.theme({
  "&": { color: "var(--studio-ink)", backgroundColor: "var(--studio-editor)", fontSize: "13px" },
  "&.cm-focused, .cm-content:focus-visible": { outline: "none" },
  ".cm-scroller": { height: "var(--editor-height, 17.5rem)", minHeight: 0, overflow: "auto", fontFamily: "var(--font-geist-mono, Consolas), monospace", lineHeight: "1.65" },
  // CodeMirror already offsets the line numbers using the content padding.
  ".cm-content": { paddingBlock: "10px", paddingInline: "4px" },
  ".cm-cursor": { borderLeftColor: "var(--studio-ink)", borderLeftWidth: "2px", marginLeft: "-1px" },
  "& .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--studio-accent) 25%, transparent)",
  },
  ".cm-gutters": { color: "var(--studio-muted)", backgroundColor: "var(--studio-editor)", borderColor: "var(--studio-line)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 9px" },
});
const externalChange = Annotation.define<boolean>();

export function CopyButton({ text, label = "Copy", disabled }: { text: string; label?: string; disabled?: boolean }) {
  const [feedback, setFeedback] = useState<ClipboardFeedback>(null);
  const [clipboard] = useState(() => createClipboardFeedback((value) => navigator.clipboard.writeText(value), setFeedback));
  useEffect(() => clipboard.cancel, [clipboard]);
  const result = feedback?.text === text ? feedback : undefined;
  return <span className="relative inline-flex min-w-0">
    <Button variant="quiet" disabled={disabled} className="justify-start" aria-label={label}
      title={label === "Copy" ? undefined : label} onClick={() => void clipboard.copy(text)}>
      {result?.copied ? <Check size={14} className="text-positive" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      <span className="inline-grid grid-cols-1 grid-rows-1 text-left"><span className="invisible col-start-1 row-start-1" aria-hidden="true">Copied!</span>
        <span className="invisible col-start-1 row-start-1" aria-hidden="true">{label}</span>
        <span className="col-start-1 row-start-1" aria-live="polite">{result?.copied ? "Copied!" : label}</span></span>
    </Button>
    {result && !result.copied && <span role="alert" className="absolute top-full right-0 z-20 w-max max-w-52 rounded-md border border-line bg-raised px-2 py-1 text-xs text-negative">Clipboard unavailable.</span>}
  </span>;
}

export function parseJson(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("JSON numbers must be finite.");
    return value;
  });
}

/** Optional per-open-tab memory. Never serialize this reference to storage or an API. */
export type JsonEditorSessionRef = { current: { doc: string; state: ReturnType<EditorState["toJSON"]>; top: number; left: number } | null };

export function JsonEditor({ value, onChange, label, disabled = false, compact = false, fill = false, placeholder, error, validateWhileEditing = true, editorExtensions = [], sessionRef, sourceLanguage }: {
  value: string; onChange: (value: string) => void; label: string; disabled?: boolean; compact?: boolean; fill?: boolean;
  placeholder?: string; error?: string; validateWhileEditing?: boolean; editorExtensions?: Extension; sessionRef?: JsonEditorSessionRef;
  sourceLanguage?: Extension;
}) {
  const errorId = useId();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const readOnly = useRef(new Compartment());
  const validation = useRef(new Compartment());
  const initial = useRef({ value, disabled, label, placeholder, editorExtensions, sessionRef, sourceLanguage });
  const updateValue = useRef(onChange);
  useEffect(() => { updateValue.current = onChange; }, [onChange]);
  useEffect(() => {
    if (!host.current) return;
    const start = initial.current;
    const extensions: Extension = [lineNumbers(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), start.sourceLanguage ?? json(),
        syntaxHighlighting(highlight), drawSelection({ drawRangeCursor: false }), start.editorExtensions,
        editorStyle, EditorView.contentAttributes.of({ "aria-label": start.label, spellcheck: "false" }),
        ...(start.placeholder ? [editorPlaceholder(start.placeholder)] : []),
        validation.current.of([]),
        readOnly.current.of([EditorState.readOnly.of(start.disabled), EditorView.editable.of(!start.disabled)]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(externalChange))) {
            updateValue.current(update.state.doc.toString());
          }
        })];
    const previous = start.sessionRef?.current;
    // A changed document invalidates the cached history. Rebuild extensions so
    // callbacks always belong to this mounted editor rather than the old view.
    const restored = previous && previous.doc === start.value ? previous : undefined;
    let state: EditorState;
    try {
      state = restored ? EditorState.fromJSON(restored.state, { extensions }, { history: historyField })
        : EditorState.create({ doc: start.value, extensions });
    } catch {
      state = EditorState.create({ doc: start.value, extensions });
    }
    const editor = new EditorView({ state, parent: host.current });
    view.current = editor;
    const frame = restored ? requestAnimationFrame(() => {
      editor.scrollDOM.scrollTop = restored.top;
      editor.scrollDOM.scrollLeft = restored.left;
    }) : undefined;
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (start.sessionRef) start.sessionRef.current = {
        doc: editor.state.doc.toString(), state: editor.state.toJSON({ history: historyField }),
        top: editor.scrollDOM.scrollTop, left: editor.scrollDOM.scrollLeft,
      };
      view.current = null; editor.destroy();
    };
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
        annotations: [externalChange.of(true), Transaction.addToHistory.of(false)],
      });
    }
  }, [value]);
  useEffect(() => {
    view.current?.dispatch({ effects: readOnly.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]) });
  }, [disabled]);

  const { formatted, invalid } = useMemo(() => {
    if (sourceLanguage !== undefined || !value.trim()) return { formatted: undefined, invalid: false };
    try { return { formatted: JSON.stringify(parseJson(value), null, 2), invalid: false }; }
    catch { return { formatted: undefined, invalid: true }; }
  }, [value, sourceLanguage]);
  const errorMessage = error ?? (validateWhileEditing && invalid && !disabled ? "Enter valid JSON with finite numbers." : undefined);
  useEffect(() => {
    view.current?.dispatch({ effects: validation.current.reconfigure(errorMessage
      ? EditorView.contentAttributes.of({ "aria-invalid": "true", "aria-describedby": errorId }) : []) });
  }, [errorId, errorMessage]);

  return <div className={`${styles.editor} min-w-0 ${compact ? "overflow-clip rounded-md border border-line" : ""} ${fill ? "lg:flex lg:min-h-0 lg:flex-1 lg:flex-col" : ""}`}>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-line px-2 py-1">
      <span className={`${styles.label} px-1 text-xs font-medium text-secondary`}>{label}</span>
      <div className="flex flex-wrap items-center gap-1">
        {sourceLanguage === undefined && <Button variant="quiet" disabled={disabled || formatted === undefined} onClick={() => {
          const editor = view.current;
          if (editor && formatted !== undefined) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: formatted } });
        }} title="Format JSON"><ListTree size={14} aria-hidden="true" /> Format</Button>}
        <CopyButton text={value} disabled={!value || disabled} />
      </div>
    </div>
    <div ref={host} className={`min-w-0 ${compact ? "[--editor-height:9rem]" : ""} ${fill
      ? "lg:min-h-0 lg:flex-1 lg:[--editor-height:auto] lg:[&>.cm-editor]:h-full" : ""}`} />
    {errorMessage && <p id={errorId} role="status" className="border-t border-line px-3 py-2 text-xs text-negative">{errorMessage}</p>}
  </div>;
}

function colorize(text: string) {
  const parts = [];
  let previous = 0;
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(previous, match.index));
    const token = match[1] ? match[2] ? "property" : "string" : /^[a-z]/.test(match[0]) ? "literal" : "number";
    parts.push(<span key={match.index} style={{ color: tokens[token] }}>{match[1] ?? match[0]}</span>);
    if (match[2]) parts.push(match[2]);
    previous = match.index + match[0].length;
  }
  parts.push(text.slice(previous));
  return parts;
}

export function CodeViewer({ text, json = false, className = "", label = "Code preview" }: {
  text: string; json?: boolean; className?: string; label?: string;
}) {
  const display = useMemo(() => json && text.length < 64 * 1024 ? colorize(text) : text, [text, json]);
  return <pre tabIndex={0} aria-label={label} className={`studio-code ${className}`}>{display}</pre>;
}
