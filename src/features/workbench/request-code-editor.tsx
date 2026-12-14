/** Purpose: Provides Workbench editing features without changing the legacy or preview editor. */

import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap } from "@codemirror/view";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import type { ComponentProps } from "react";
import { JsonEditor } from "@/features/playground/workspace-code";

// Theme variables resolve in both explicit and system themes; no separate editor theme is needed.
export const activeLineExtensions = [
  indentUnit.of("  "), EditorState.tabSize.of(2),
  highlightActiveLine(), highlightActiveLineGutter(),
  indentationMarkers({ highlightActiveBlock: true, markerType: "fullScope", colors: {
    light: "var(--dp-code-rule)", dark: "var(--dp-code-rule)",
    activeLight: "var(--dp-tree-guide-active)", activeDark: "var(--dp-tree-guide-active)",
  } }),
  EditorView.editorAttributes.of(({ state }) => ({
    class: state.selection.ranges.some((range) => !range.empty) ? "dp-cursor-line-editor dp-code-has-selection" : "dp-cursor-line-editor",
  })),
];

export const professionalEditorExtensions = [
  ...activeLineExtensions,
  closeBrackets(), bracketMatching(), indentOnInput(), foldGutter({ markerDOM: (open) => {
    const marker = document.createElement("span");
    marker.className = open ? "dp-fold-marker dp-fold-open" : "dp-fold-marker dp-fold-closed";
    marker.textContent = open ? "⌄" : "›";
    marker.title = open ? "Fold code" : "Unfold code";
    return marker;
  } }),
  search({ top: true }), highlightSelectionMatches(),
  Prec.high(keymap.of([...closeBracketsKeymap, ...searchKeymap, ...foldKeymap, indentWithTab])),
];

export function RequestJsonEditor({ className, ...props }: Omit<ComponentProps<typeof JsonEditor>, "editorExtensions"> & { className: string }) {
  return <div className={className}><JsonEditor {...props} editorExtensions={professionalEditorExtensions} /></div>;
}
