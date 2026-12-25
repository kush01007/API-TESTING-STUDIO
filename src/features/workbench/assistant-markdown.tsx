/** Purpose: Renders a safe Markdown subset with collapsible and copyable syntax-highlighted examples. */

import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import { CodeViewer, CopyButton } from "@/features/playground/workspace-code";

const inlineTokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
const codeTokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\/\/|#)[^\n]*|\b(?:const|let|var|return|function|async|await|using|class|public|static|package|import|from|def|if|else|try|catch|for|new|curl|true|false|null|nil|None)\b|\b\d+(?:\.\d+)?\b)/g;

function inline(value: string) {
  return value.split(inlineTokens).map((part, index) => part.startsWith("`") && part.endsWith("`") ? <code key={index}>{part.slice(1, -1)}</code>
    : part.startsWith("**") && part.endsWith("**") ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part.startsWith("*") && part.endsWith("*") ? <em key={index}>{part.slice(1, -1)}</em> : part);
}

function prose(text: string) {
  return text.trim().split(/\n{2,}/).filter(Boolean).map((block, index) => {
    const lines = block.split("\n");
    if (lines.every((line) => /^\s*[-*] /.test(line))) return <ul key={index}>{lines.map((line, i) => <li key={i}>{inline(line.replace(/^\s*[-*] /, ""))}</li>)}</ul>;
    if (lines.every((line) => /^\s*\d+\. /.test(line))) return <ol key={index}>{lines.map((line, i) => <li key={i}>{inline(line.replace(/^\s*\d+\. /, ""))}</li>)}</ol>;
    if (lines.every((line) => /^> ?/.test(line))) return <blockquote key={index}>{inline(lines.map((line) => line.replace(/^> ?/, "")).join(" "))}</blockquote>;
    return <div key={index}>{lines.map((line, i) => /^#{1,6} /.test(line)
      ? <h4 key={i}>{inline(line.replace(/^#+ /, ""))}</h4> : <p key={i}>{inline(line)}</p>)}</div>;
  });
}

function CodeExample({ code, language }: { code: string; language: string }) {
  return <details className="dp-assistant-code" open><summary className="dp-disclosure"><ChevronRight size={14} />{language || "Code example"}</summary>
    <div className="dp-assistant-code-toolbar"><CopyButton text={code} label="Copy code" /></div>
    {/^(?:json|jsonc)$/i.test(language) ? <CodeViewer text={code} json /> :
      <pre tabIndex={0} aria-label={language ? `${language} code` : "Code example"} className="studio-code">
        {code.split(codeTokens).map((token, index) => index % 2 ? <span key={index} className={/^["']/.test(token) ? "dp-assistant-code-string"
          : /^(?:\/\/|#)/.test(token) ? "dp-assistant-code-comment" : "dp-assistant-code-keyword"}>{token}</span> : token)}
      </pre>}
  </details>;
}

export function AssistantMarkdown({ text }: { text: string }) {
  const blocks = text.split(/```([\w+#.-]{0,30})[^\n]*\n([\s\S]*?)```/g);
  return <div className="dp-assistant-markdown">{blocks.map((block, index) => index % 3 === 2
    ? <CodeExample key={index} language={blocks[index - 1]} code={block.trimEnd()} />
    : index % 3 === 0 && <Fragment key={index}>{prose(block)}</Fragment>)}</div>;
}
