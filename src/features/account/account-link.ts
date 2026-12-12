/** Purpose: Gives account pages access to the token fragment without sending it in a GET request. */

export function tokenFromLink() {
  return new URLSearchParams(window.location.hash.slice(1)).get("token");
}

export function subscribeToLink(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

export function clearLink() {
  window.history.replaceState(window.history.state, "", window.location.pathname);
}
