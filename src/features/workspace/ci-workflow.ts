/** Purpose: Generates a safe caller for the versioned, SHA-pinned Studio workflow. */

export type WorkflowOptions = {
  repository: string; sha: string; kind: "suite" | "workflow" | "regression"; definition: string; project: string;
  environment?: string; caseId?: string; branches: string[]; push: boolean; pull: boolean;
  cancelSuperseded: boolean; allowFailure: boolean; timeout: number;
  contracts?: boolean; breaking?: boolean;
};

export function generateStudioWorkflow(settings: WorkflowOptions) {
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!/^[a-zA-Z\d_.-]+\/[a-zA-Z\d_.-]+$/.test(settings.repository) || !/^[a-f0-9]{40}$/i.test(settings.sha) ||
      !uuid.test(settings.definition) || !uuid.test(settings.project) || (settings.environment && !uuid.test(settings.environment)) ||
      !["suite", "workflow", "regression"].includes(settings.kind) ||
      (settings.caseId && (settings.kind !== "suite" || !/^[\w.-]{1,120}$/.test(settings.caseId))) ||
      !Number.isInteger(settings.timeout) || settings.timeout < 1 || settings.timeout > 3600 ||
      settings.branches.some((name) => !/^[\w./*-]{1,100}$/.test(name)) || ((settings.push || settings.pull) && !settings.branches.length)) return "";
  const branchList = JSON.stringify(settings.branches);
  return [
    "name: API testing", "on:", "  workflow_dispatch:",
    ...(settings.push ? ["  push:", `    branches: ${branchList}`] : []),
    ...(settings.pull ? ["  pull_request:", `    branches: ${branchList}`] : []),
    "permissions: {}",
    ...(settings.cancelSuperseded ? ["concurrency:", "  group: studio-${{ github.workflow }}-${{ github.ref }}", "  cancel-in-progress: true"] : []),
    "jobs:", "  studio:",
    ...(settings.pull ? ["    if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository"] : []),
    `    uses: ${settings.repository}/.github/workflows/studio-execution.yml@${settings.sha}`, "    with:",
    `      kind: ${JSON.stringify(settings.kind)}`, `      definition: ${JSON.stringify(settings.definition)}`,
    `      project: ${JSON.stringify(settings.project)}`,
    ...(settings.environment ? [`      environment: ${JSON.stringify(settings.environment)}`] : []),
    ...(settings.caseId ? [`      case: ${JSON.stringify(settings.caseId)}`] : []),
    ...(settings.contracts ? ["      contracts: true"] : []),
    ...(settings.breaking ? ["      breaking: true"] : []),
    `      timeout: ${settings.timeout}`, `      allow-failure: ${settings.allowFailure}`,
    "      server: ${{ vars.STUDIO_SERVER }}",
    "      device: ${{ vars.STUDIO_LOCAL_DEVICE }}",
    "      cli-tarball: ${{ vars.STUDIO_CLI_TARBALL }}", "      cli-sha256: ${{ vars.STUDIO_CLI_SHA256 }}",
    "    secrets:", "      studio-token: ${{ secrets.STUDIO_TOKEN }}", "",
  ].join("\n");
}
