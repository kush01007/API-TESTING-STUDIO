/** Purpose: Submits transactional email and reports safe development-only Brevo diagnostics. */

import "server-only";

const brevoOrigin = "https://api.brevo.com";
const variables = ["BREVO_API_KEY", "BREVO_SENDER_EMAIL", "BREVO_SENDER_NAME"] as const;

async function rejectionHint(reply: Response, submission = false) {
  if (reply.status === 401 || reply.status === 403) {
    // Provider messages can contain IP addresses and other private details. Only emit fixed descriptions.
    const data: unknown = await reply.json().catch(() => null);
    const code = data && typeof data === "object" && "code" in data ? data.code : null;
    const message = data && typeof data === "object" && "message" in data && typeof data.message === "string"
      ? data.message.trim() : "";
    if (/^(?:we have detected you are using an )?unrecogni[sz]ed IP address\b/i.test(message) ||
        /^(?:your )?IP address (?:is )?not authori[sz]ed\b/i.test(message)) {
      return "Brevo blocked the server's IP address. Check Authorized IPs.";
    }
    if (code === "permission_denied" || /^access denied for resource\b/i.test(message)) {
      return "Brevo reported insufficient permissions. Check the key's Transactional Email permissions.";
    }
    if (/^key not found\b/i.test(message)) return "Brevo did not recognize the API key.";
  } else {
    await reply.body?.cancel().catch(() => {});
  }

  switch (reply.status) {
    case 400: return submission
      ? "Request rejected. Check the sender setup and message configuration."
      : "Brevo rejected the transactional email statistics request.";
    case 401: return "Brevo rejected authentication. Check the API key and authorized IP settings.";
    case 402: return "Check the Brevo account's plan and sending credits.";
    case 403: return "Access denied without a specific reason. Check Transactional Email permissions and authorized IP settings.";
    case 429: return "Brevo rate limit reached.";
    default: return reply.status >= 500 ? "Brevo reported a server error." : "Brevo returned an unexpected HTTP status.";
  }
}

function connectionHint(error: unknown) {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    ? "The request timed out."
    : "Could not complete the connection to Brevo. Check network access.";
}

export async function checkBrevoConnectivity() {
  if (process.env.NODE_ENV !== "development") return;
  const missing = variables.filter((name) => !process.env[name]?.trim());
  if (missing.length) console.warn(`[Brevo] Configuration incomplete. Missing ${missing.join(", ")}.`);
  else console.info("[Brevo] Configuration present.");

  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) {
    console.info("[Brevo] API connectivity check skipped because the API key is missing.");
    return;
  }
  try {
    const reply = await fetch(`${brevoOrigin}/v3/smtp/statistics/aggregatedReport?days=1`, {
      headers: { "api-key": key, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(3_000),
      cache: "no-store",
    });
    if (reply.ok) {
      void reply.body?.cancel().catch(() => {});
      console.info(`[Brevo] API connectivity check passed (HTTP ${reply.status}).`);
    } else {
      console.warn(`[Brevo] API connectivity check failed (HTTP ${reply.status}). ${await rejectionHint(reply)}`);
    }
  } catch (error) {
    console.warn(`[Brevo] API connectivity check failed. ${connectionHint(error)}`);
  }
}

function senderConfig() {
  const key = process.env.BREVO_API_KEY?.trim();
  const email = process.env.BREVO_SENDER_EMAIL?.trim();
  const name = process.env.BREVO_SENDER_NAME?.trim();
  return key && email && name ? { key, sender: { email, name } } : null;
}

export function emailDeliveryConfigured() {
  return Boolean(senderConfig());
}

export async function sendTransactionalEmail(
  to: { email: string; name: string },
  message: { subject: string; textContent: string; htmlContent: string },
) {
  const development = process.env.NODE_ENV === "development";
  const config = senderConfig();
  if (!config) {
    if (development) console.warn("[Brevo] Email submission skipped because the sender configuration is incomplete.");
    return false;
  }
  try {
    const reply = await fetch(`${brevoOrigin}/v3/smtp/email`, {
      method: "POST",
      headers: { "api-key": config.key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sender: config.sender, to: [to], ...message }),
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    if (development && reply.ok) {
      const data: unknown = await reply.json().catch(() => null);
      const id = data && typeof data === "object" && "messageId" in data ? data.messageId : null;
      // Only log the documented SMTP message identifier shape. Provider bodies may contain sensitive data.
      const reference = typeof id === "string" && !id.includes(config.key) &&
        id.toLowerCase() !== `<${to.email.toLowerCase()}>` && id.toLowerCase() !== `<${config.sender.email.toLowerCase()}>` &&
        /^<[\w.+-]{1,128}@[a-z0-9.-]{1,125}>$/i.test(id) ? ` Message ID ${id}.` : "";
      console.info(`[Brevo] Email accepted (HTTP ${reply.status}).${reference} Delivery is unconfirmed.`);
    } else if (development) {
      console.warn(`[Brevo] Email submission failed (HTTP ${reply.status}). ${await rejectionHint(reply, true)}`);
    } else {
      await reply.body?.cancel().catch(() => {});
    }
    return reply.ok;
  } catch (error) {
    if (development) console.warn(`[Brevo] Email submission failed. ${connectionHint(error)}`);
    return false;
  }
}
