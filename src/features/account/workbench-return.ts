/** Purpose: Carries the development workbench destination through shared authentication pages. */

export function isWorkbenchReturn(value: unknown, development: boolean) {
  return development && value === "workbench";
}

export function withWorkbenchReturn(path: string, workbench: boolean) {
  return workbench ? `${path}${path.includes("?") ? "&" : "?"}return=workbench` : path;
}
