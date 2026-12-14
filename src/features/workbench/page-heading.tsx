/** Purpose: Renders the approved heading for Workbench pages. */

import type { ReactNode } from "react";

export function PageHeading({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon">{icon}</span><div><h1>{title}</h1><p>{description}</p></div></div>{action}</header>;
}
