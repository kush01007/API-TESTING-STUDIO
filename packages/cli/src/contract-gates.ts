/** Purpose: Converts machine-readable contract comparisons into CI exit codes. */

export function contractExit(results: { breaking: number }[], fail: boolean) {
  if (!Array.isArray(results) || results.some((item) => !Number.isSafeInteger(item.breaking) || item.breaking < 0)) return 2;
  return fail && results.some((item) => item.breaking > 0) ? 1 : 0;
}
