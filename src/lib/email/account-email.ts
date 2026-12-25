/** Purpose: Builds branded, escaped HTML and plain-text authentication emails. */

type EmailKind = "verify" | "reset" | "setup";

const copy = {
  setup: { title: "Set your Studio password", intro: "Sign in with Google on this account before opening the link to add a password.",
    action: "Set password", expires: "This link expires in 15 minutes." },
  verify: { title: "Verify your email", intro: "Confirm this address to open your API Testing Studio workspace. You can open the link in any browser that can reach the studio.",
    action: "Verify email", expires: "This link expires in 24 hours." },
  reset: { title: "Reset your password", intro: "You requested a new password for your API Testing Studio account.",
    action: "Reset password", expires: "This link expires in 30 minutes." },
} satisfies Record<EmailKind, Record<string, string>>;

function escapeHtml(value: string) {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

export function accountEmail(kind: EmailKind, name: string, link: URL) {
  const { title, intro, action, expires } = copy[kind];
  const href = escapeHtml(link.href);
  const footer = "You can ignore this email if you did not request it.";
  return {
    subject: `${title} · API Testing Studio`,
    textContent: `Hi ${name},\n\n${intro}\n\n${action}: ${link.href}\n\n${expires} ${footer}`,
    htmlContent: `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
    <body style="margin:0;background:#f7f8fa;color:#18181b;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" style="padding:28px 12px"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid #e1e3e8;border-radius:12px">
    <tr><td style="padding:18px 24px;border-bottom:1px solid #e1e3e8;color:#4338ca;font-size:14px;font-weight:bold;text-align:left">API Testing Studio</td></tr>
    <tr><td style="padding:24px;text-align:left">
    <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25">${title}</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:1.6">Hi ${escapeHtml(name)},</p>
    <p style="margin:0;font-size:15px;line-height:1.6">${intro}</p>
    <p style="margin:22px 0 16px"><a href="${href}" style="display:inline-block;background:#4f46e5;color:#fff;border-radius:7px;padding:13px 19px;text-decoration:none;font-size:15px;font-weight:bold">${action}</a></p>
    <p style="margin:0;font-size:13px;line-height:1.6;color:#52525b">${expires}</p>
    </td></tr>
    <tr><td style="padding:16px 24px;border-top:1px solid #e1e3e8;text-align:left;font-size:13px;line-height:1.6;color:#52525b">
    <p style="margin:0 0 8px">${footer}</p>
    <p style="margin:0">If the button fails, copy this address into your browser</p>
    <code style="color:#4338ca;overflow-wrap:anywhere;word-break:break-all">${href}</code>
    </td></tr></table></td></tr></table></body></html>`,
  };
}
