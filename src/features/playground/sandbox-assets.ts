/** Purpose: Defines the exact raster fixture permitted as an inline sandbox preview. */

export const sandboxPixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf9sAAAAASUVORK5CYII=";

export function approvedSandboxRaster(type: string, bytes: Uint8Array) {
  if (type !== "image/png" || bytes.length !== 68) return;
  const approved = atob(sandboxPixel);
  if (bytes.length === approved.length && bytes.every((byte, index) => byte === approved.charCodeAt(index))) return "sandbox-pixel" as const;
}
