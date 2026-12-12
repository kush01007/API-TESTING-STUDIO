/** Purpose: Provides a local initials avatar for the account settings and workspace menu. */

export function AccountAvatar({ name, className = "size-8" }: { name: string; className?: string }) {
  const initials = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]?.toUpperCase()).join("") || "?";
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full border border-line bg-active font-semibold text-accent-ink ${className}`}>{initials}</span>;
}
