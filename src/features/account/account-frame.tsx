/** Purpose: Provides shared studio branding, typography and theme controls for account pages. */

import { Braces } from "lucide-react";
import type { ReactNode } from "react";
import { ThemePicker } from "@/features/playground/theme-picker";
import { AccountWorkspacePreview } from "./account-workspace-preview";
import styles from "./account-frame.module.css";

export function AccountFrame({ title, description, children, icon, wide = false, split = false }: {
  title: string; description?: string; children?: ReactNode; icon?: ReactNode; wide?: boolean; split?: boolean;
}) {
  const heading = <div>
    <div className="flex items-center gap-2.5">
      {icon && <span className="shrink-0 text-secondary" aria-hidden="true">{icon}</span>}
      <h1 className="text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
    </div>
    {description && <p className="mt-2 wrap-anywhere text-sm leading-relaxed text-secondary">{description}</p>}
  </div>;

  return <div className={`studio-account-frame ${styles.frame} flex min-h-dvh min-w-0 flex-col`}>
    <header className="flex min-h-14 items-center justify-between gap-3 border-b border-line px-5 sm:px-8">
      <div className="flex min-w-0 items-center gap-2 font-semibold">
        <Braces size={21} strokeWidth={1.9} className="shrink-0 text-accent-ink" aria-hidden="true" />
        <span className="truncate">API Testing Studio</span>
      </div>
      <ThemePicker />
    </header>
    {split ? <main className="grid min-w-0 flex-1 lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
      <aside aria-label="About API Testing Studio" className="hidden min-w-0 items-center justify-center border-r border-line bg-sidebar px-10 py-6 lg:flex xl:px-14">
        <div className="w-full min-w-0 max-w-lg">
          <h2 className="text-2xl leading-tight font-semibold tracking-tight">API requests and tests</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-secondary">Inspect responses, validate assertions and rerun saved tests.</p>
          <AccountWorkspacePreview />
        </div>
      </aside>
      <section className="flex min-w-0 justify-center px-5 py-6 sm:px-8 lg:items-center">
        <div className="w-full min-w-0 max-w-sm">
          {heading}
          {children}
        </div>
      </section>
    </main> : <main className={`mx-auto w-full min-w-0 flex-1 px-5 py-9 sm:px-8 ${wide ? "max-w-4xl sm:py-12" : "max-w-md sm:pt-20"}`}>
      {heading}
      {children}
    </main>}
  </div>;
}
