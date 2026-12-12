/** Purpose: Gives the preview editors subtle indentation and cursor guides. */

import { getIndentUnit } from "@codemirror/language";
import { countColumn, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, highlightActiveLine, highlightActiveLineGutter, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { useEffect, useRef, type ComponentProps } from "react";
import { JsonEditor } from "@/features/playground/workspace-code";

function buildIndentGuides(view: EditorView) {
  const { state, viewport } = view;
  const unit = getIndentUnit(state);
  const guides = new RangeSetBuilder<Decoration>();
  const lastLine = state.doc.lineAt(viewport.to).number;

  for (let number = state.doc.lineAt(viewport.from).number; number <= lastLine; number++) {
    const line = state.doc.line(number);
    const whitespace = line.text.match(/^[ \t]+/)?.[0] ?? "";
    const depth = Math.floor(countColumn(whitespace, state.tabSize) / unit);
    if (depth === 0) continue;
    guides.add(line.from, line.from, Decoration.line({ attributes: {
      class: "dp-indent-guides",
      style: `--dp-indent-width:${depth * unit}ch;--dp-indent-step:${unit}ch`,
    } }));
  }

  return guides.finish();
}

const indentGuides = ViewPlugin.fromClass(class {
  decorations;

  constructor(view: EditorView) {
    this.decorations = buildIndentGuides(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = buildIndentGuides(update.view);
  }
}, { decorations: (plugin) => plugin.decorations });

export const activeLineExtensions = [
  highlightActiveLine(),
  highlightActiveLineGutter(),
  indentGuides,
  EditorView.editorAttributes.of(({ state }) => ({
    class: state.selection.ranges.some((range) => !range.empty)
      ? "dp-cursor-line-editor dp-code-has-selection"
      : "dp-cursor-line-editor",
  })),
];

export function PreviewJsonEditor({ className, ...props }: ComponentProps<typeof JsonEditor> & { className: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Extend the existing editor instance so this focus treatment stays local to the preview.
    const editor = host.current?.querySelector<HTMLElement>(".cm-editor");
    const view = editor && EditorView.findFromDOM(editor);
    view?.dispatch({ effects: StateEffect.appendConfig.of(activeLineExtensions) });
  }, []);

  return <div ref={host} className={className}><JsonEditor {...props} /></div>;
}
