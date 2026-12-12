/** Purpose: Recognizes credential names consistently in playground output and previews. */

export const secretName = /^(authorization|proxy-authorization|cookie|set-cookie|authentication-info|proxy-authentication-info|(?:[a-z\d]+[-_])*(?:api[-_]?key|(?:access|refresh)[-_]?token|token|password))$/i;

export function isSensitiveName(name: string): boolean {
  return secretName.test(name) || /(?:token|credential|secret|password|session|api[-_]?key|authorization|cookie)/i.test(name);
}
