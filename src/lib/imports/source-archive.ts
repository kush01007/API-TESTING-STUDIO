/** Purpose: Reads bounded source archives entirely in memory and rejects unsafe ZIP entries. */

import { inflateRawSync, crc32 } from "node:zlib";
import { allowedSource, sourceLimits, type Source } from "@/engine/discovery/source";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

export const archiveLimit = 2 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
function invalid(): never { throw new WorkspaceInputError("Use a valid ZIP with regular files, safe paths and no encryption."); }

export function sourceText(path: string, bytes: Uint8Array): Source {
  if (!allowedSource(path) || bytes.length > sourceLimits.file) throw new WorkspaceInputError("Choose supported source files up to 128 KiB each.");
  let text: string;
  try { text = decoder.decode(bytes); } catch { throw new WorkspaceInputError("Source must be UTF-8 text."); }
  if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]|-----BEGIN [^\n]*PRIVATE KEY-----/.test(text)) throw new WorkspaceInputError("Remove empty files, binary content and private keys.");
  return { path, text };
}

export function readArchive(bytes: Buffer): Source[] {
  if (bytes.length > archiveLimit || bytes.length < 22) invalid();
  const files: Source[] = [];
  const names = new Set<string>();
  const spans: [number, number][] = [];
  let total = 0;
  try {
    const end = bytes.lastIndexOf(Buffer.from("504b0506", "hex"));
    if (end < 0 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length || bytes.readUInt32LE(end + 4)) invalid();
    const count = bytes.readUInt16LE(end + 10), start = bytes.readUInt32LE(end + 16);
    if (count > 1000 || count !== bytes.readUInt16LE(end + 8) || start + bytes.readUInt32LE(end + 12) !== end) invalid();
    let offset = start;
    for (let i = 0; i < count; i++) {
      if (bytes.readUInt32LE(offset) !== 0x02014b50) invalid();
      const flags = bytes.readUInt16LE(offset + 8), method = bytes.readUInt16LE(offset + 10);
      const checksum = bytes.readUInt32LE(offset + 16), compressed = bytes.readUInt32LE(offset + 20), size = bytes.readUInt32LE(offset + 24);
      const length = bytes.readUInt16LE(offset + 28), local = bytes.readUInt32LE(offset + 42);
      const mode = bytes.readUInt32LE(offset + 38) >>> 28;
      const name = bytes.subarray(offset + 46, offset + 46 + length);
      const path = decoder.decode(name);
      if (flags & ~0x080e || ![0, 8].includes(method) || ![0, 4, 8].includes(mode) || bytes.readUInt16LE(offset + 34) ||
        !path || path.length > 512 || /[\\:\x00-\x1f]|^\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path) || names.has(path.toLowerCase())) invalid();
      names.add(path.toLowerCase());
      offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
      if (offset > end || bytes.readUInt32LE(local) !== 0x04034b50 || bytes.readUInt16LE(local + 6) !== flags ||
        bytes.readUInt16LE(local + 8) !== method || bytes.readUInt16LE(local + 26) !== length ||
        !bytes.subarray(local + 30, local + 30 + length).equals(name)) invalid();
      const data = local + 30 + length + bytes.readUInt16LE(local + 28);
      if (data + compressed > start || spans.some(([a, b]) => local < b && data + compressed > a)) invalid();
      spans.push([local, data + compressed]);
      if (mode === 4 || !allowedSource(path)) continue;
      if (size > sourceLimits.file || (total += size) > sourceLimits.bytes || files.length >= sourceLimits.files ||
        size > 100 * Math.max(1, compressed) || method === 0 && size !== compressed) throw new WorkspaceInputError("ZIP exceeds the source limits. Select a smaller project.");
      const raw = bytes.subarray(data, data + compressed);
      const content = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
      if (content.length !== size || crc32(content) !== checksum) invalid();
      files.push(sourceText(path, content));
    }
    if (offset !== end) invalid();
  } catch (error) {
    if (error instanceof WorkspaceInputError) throw error;
    invalid();
  }
  if (!files.length) throw new WorkspaceInputError("No eligible source files were found in the ZIP.");
  return files;
}
