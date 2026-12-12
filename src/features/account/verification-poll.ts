/** Purpose: Checks the existing studio session sequentially while email verification is pending. */

export function watchEmailVerification(navigate: (destination: "/" | "/login") => void, request = fetch) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;

  async function check() {
    try {
      const response = await request("/api/auth/session", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) { navigate("/login"); return; }
      if (response.ok) {
        const { user } = await response.json() as { user?: { emailVerified?: boolean } };
        if (controller.signal.aborted) return;
        if (user?.emailVerified === true) { navigate("/"); return; }
      }
    } catch { /* Retry transient failures at the normal polling interval. */ }
    if (!controller.signal.aborted) timer = setTimeout(check, 4_000);
  }

  timer = setTimeout(check, 4_000);
  return () => { clearTimeout(timer); controller.abort(); };
}
