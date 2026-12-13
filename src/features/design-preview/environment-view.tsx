/** Purpose: Manages environment presets and write-only variable drafts inside the preview. */

import { useId, useState } from "react";
import { Globe2, KeyRound, Plus } from "lucide-react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { ActionMenu } from "@/features/workbench/action-menu";
import { PageHeading } from "./management-views";
import { ActionButton, Blank, SearchField, SearchMatch, type Notify, type Prompt } from "./preview-controls";
import { useUnsavedPage } from "./preview-interactions";
import type { Environment, EnvironmentVariable } from "./demo-data";

const kinds = [{ value: "text", label: "Text" }, { value: "secret", label: "Secret" }] as const;

function savedVariables(item: Environment): EnvironmentVariable[] {
  return item.variables ?? [
    { id: "base", name: "baseUrl", value: item.host, enabled: true, type: "text" },
    { id: "key", name: "apiKey", value: "", enabled: true, type: "secret", configured: true },
  ];
}

export function EnvironmentsView({ active, items, setItems, choose, project, notify, prompt, browse }: {
  active: string; items: Environment[]; setItems: (items: Environment[]) => void; choose: (id: string) => void;
  project?: string; notify: Notify; prompt: (prompt: Prompt) => void; browse: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, EnvironmentVariable[]>>({});
  const [selected, setSelected] = useState(active);
  const [search, setSearch] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const group = useId();
  useUnsavedPage(Object.keys(drafts).length > 0);
  const item = items.find(({ value }) => value === selected) ?? items[0];
  const draft = item ? drafts[item.value] : undefined;
  const rows = item ? draft ?? savedVariables(item) : [];
  function edit(next: EnvironmentVariable[]) {
    if (item) setDrafts((current) => ({ ...current, [item.value]: next }));
    setErrors({});
  }
  function clear(id: string) {
    setDrafts((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setErrors({});
  }
  function named(entry?: Environment, duplicate = false) {
    const action = duplicate ? "Duplicate environment" : entry ? "Rename environment" : "Create environment";
    prompt({ title: entry ? action : "New environment", initial: entry ? entry.label + (duplicate ? " copy" : "") : "", action,
      validate: (label) => items.some((preset) => preset.label.toLowerCase() === label.toLowerCase() && (duplicate || preset.value !== entry?.value))
        ? "An environment already uses that name." : undefined,
      run: (label) => {
      if (entry && !duplicate) {
        setItems(items.map((preset) => preset.value === entry.value ? { ...preset, label } : preset));
      } else {
        const value = crypto.randomUUID();
        const variables = entry ? savedVariables(entry).map((row) => row.type === "secret" ? { ...row, value: "", configured: false } : row) : [];
        setItems([...items, { value, label, host: entry?.host ?? "", tone: "accent", variables }]);
        setSelected(value);
        setSearch("");
      }
      notify(duplicate ? "Environment duplicated" : entry ? "Environment renamed" : "Environment created");
    } });
  }
  function save() {
    if (!item || !draft) return;
    const names = rows.map(({ name }) => name.trim());
    const fieldErrors: Record<string, string> = {};
    rows.forEach(({ id }, index) => {
      const name = names[index];
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) fieldErrors[id] = "Use 1–64 letters, numbers or underscores, starting with a letter or underscore.";
      else if (names.indexOf(name) !== index) fieldErrors[id] = "Use a unique variable name.";
    });
    const firstError = Object.keys(fieldErrors)[0];
    if (firstError) {
      setErrors(fieldErrors);
      document.getElementById(`${group}-name-${firstError}`)?.focus();
      return;
    }
    const variables = rows.map((row, index) => row.type === "secret"
      ? { ...row, name: names[index], configured: Boolean(row.configured || row.value), value: "" }
      : { ...row, name: names[index] });
    const host = variables.find((row) => row.name === "baseUrl" && row.enabled && row.type === "text")?.value ?? "";
    setItems(items.map((preset) => preset.value === item.value ? { ...preset, host, variables } : preset));
    clear(item.value);
    notify("Variables saved");
  }

  return <div className="dp-page dp-workpage">
    <PageHeading icon={<Globe2 size={20} />} title="Environments" description={project ? `Variable presets for ${project}.` : "Environment presets belong to a project."}
      action={project && <Button variant="primary" onClick={() => named()}><Plus size={15} />New environment</Button>} />
    {!project ? <Blank title="Choose a project" action={<Button onClick={browse}>Browse projects</Button>}>Select a project to manage its variable presets.</Blank> :
      <div className="dp-workgrid">
        <aside className="dp-worknav" aria-label="Environment explorer">
          <div className="dp-pane-heading"><h2>Environment explorer</h2></div>
          <SearchField label="Find environments" value={search} onChange={setSearch} />
          {items.filter(({ label }) => label.toLowerCase().includes(search.trim().toLowerCase())).map((entry) => <div className="dp-manage-row" data-selected={item?.value === entry.value} key={entry.value}>
            <button type="button" aria-pressed={item?.value === entry.value} onClick={() => { setSelected(entry.value); setErrors({}); }}>
              <Globe2 size={14} /><SearchMatch text={entry.label} query={search} truncate />{drafts[entry.value] && <span className="dp-dot" aria-label="Unsaved changes" />}
              {entry.value === active && <span className="dp-count">Active</span>}
            </button>
            <ActionMenu label={`Actions for ${entry.label}`} actions={[
              { label: "Rename", run: () => named(entry) }, { label: "Duplicate", run: () => named(entry, true) },
              { label: "Delete", danger: true, run: () => prompt({ title: "Delete environment?", description: `Remove ${entry.label} and its variables from this project preview.${drafts[entry.value] ? " Unsaved variable edits will be discarded." : ""}`, action: "Delete environment", danger: true, run: () => {
                setItems(items.filter(({ value }) => value !== entry.value)); clear(entry.value);
                if (active === entry.value) choose("");
                notify("Environment deleted");
              } }) },
            ]} />
          </div>)}
          {search.trim() && !items.some(({ label }) => label.toLowerCase().includes(search.trim().toLowerCase())) && <Blank title="No matching environments" action={<Button onClick={() => setSearch("")}>Clear search</Button>}>Try another preset name.</Blank>}
        </aside>
        <section className="dp-workpane" aria-label="Variable editor">
          {item ? <>
            <div className="dp-pane-heading"><div><h2>{item.label}</h2><p>Available to request drafts in this preview.</p></div><div className="dp-actions">
              {draft && <span className="dp-status" data-tone="warning" role="status">Unsaved changes</span>}
              <ActionButton reason={item.value === active ? "This environment is already selected for the project." : undefined} onClick={() => { choose(item.value); notify("Environment selected"); }}>{item.value === active ? "Active environment" : "Set active"}</ActionButton>
            </div></div>
            <form className="dp-pane-body dp-env-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
              <div className="dp-pane-toolbar"><h3>Variables <span className="dp-count">{rows.length}</span></h3><Button onClick={() => edit([...rows, { id: crypto.randomUUID(), name: "", value: "", enabled: true, type: "text" }])}><Plus size={14} />Add variable</Button></div>
              {rows.length ? <div className="dp-table-wrap"><table className="dp-table dp-variables"><thead><tr><th>Enabled</th><th>Name</th><th>Type</th><th>Value</th><th aria-label="Actions" /></tr></thead><tbody>
                {rows.map((row, index) => {
                  const label = row.name || `variable ${index + 1}`;
                  const patch = (change: Partial<EnvironmentVariable>) => edit(rows.map((entry) => entry.id === row.id ? { ...entry, ...change } : entry));
                  return <tr key={row.id}><td><input type="checkbox" aria-label={`Enable ${label}`} checked={row.enabled} onChange={(event) => patch({ enabled: event.target.checked })} /></td>
                    <td><input id={`${group}-name-${row.id}`} aria-label={`Variable ${index + 1} name`} className="studio-control" value={row.name}
                      aria-invalid={Boolean(errors[row.id])} aria-describedby={errors[row.id] ? `${group}-error-${row.id}` : undefined}
                      onChange={(event) => patch({ name: event.target.value })} />
                      {errors[row.id] && <small id={`${group}-error-${row.id}`} role="alert" className="dp-field-error">{errors[row.id]}</small>}</td>
                    <td><Dropdown label={`Type for ${label}`} value={row.type} options={kinds} onChange={(type) => patch({ type, value: "", configured: false })} /></td>
                    <td><input aria-label={row.name === "baseUrl" ? "Base URL" : `Value for ${label}`} type={row.type === "secret" ? "password" : "text"} autoComplete="off"
                      className="studio-control" value={row.value} maxLength={2048} placeholder={row.configured ? "Configured · enter replacement" : "Enter value"}
                      onChange={(event) => patch({ value: event.target.value })} /></td>
                    <td><ActionMenu label={`Variable actions for ${label}`} actions={[
                      { label: "Duplicate", run: () => edit([...rows, { ...row, id: crypto.randomUUID(), name: "", ...(row.type === "secret" ? { value: "", configured: false } : {}) }]) },
                      { label: "Remove", danger: true, run: () => {
                        edit(rows.filter(({ id }) => id !== row.id));
                        if (item && (row.type !== "secret" || !row.value)) notify("Variable removed from the draft", "info", () => {
                          setDrafts((current) => {
                            const remaining = current[item.value];
                            if (!remaining || remaining.some(({ id }) => id === row.id)) return current;
                            return { ...current, [item.value]: [...remaining.slice(0, index), row, ...remaining.slice(index)] };
                          });
                        });
                      } },
                    ]} /></td></tr>;
                })}
              </tbody></table></div> : <Blank title="No variables yet">Add a variable to reuse it in request drafts.</Blank>}
              <p className="dp-help-line"><KeyRound size={14} />Use <code>{"{{baseUrl}}"}</code> in request URLs. Use enabled secret variables in headers and authentication. Secret values are write-only in this preview.</p>
              <div className="dp-pane-toolbar dp-form-footer">
                <ActionButton reason={draft ? undefined : "There are no unsaved variables."} onClick={() => prompt({
                  title: "Discard unsaved variables?", description: `Edits to variables in ${item.label} will be lost.`, action: "Discard changes", danger: true, run: () => clear(item.value),
                })}>Discard changes</ActionButton>
                <ActionButton type="submit" variant="primary" reason={draft ? undefined : "Edit or add a variable before saving."}>Save variables</ActionButton>
              </div>
            </form>
          </> : <Blank title="No environments" action={<Button onClick={() => named()}>New environment</Button>}>Create a preset to organize reusable variables.</Blank>}
        </section>
      </div>}
  </div>;
}
