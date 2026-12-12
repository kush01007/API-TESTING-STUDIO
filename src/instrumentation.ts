/** Purpose: Runs the Brevo configuration and connectivity checks when the development server starts. */

export async function register() {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkBrevoConnectivity } = await import("./lib/email/brevo");
  await checkBrevoConnectivity();
}
