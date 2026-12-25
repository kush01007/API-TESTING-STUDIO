/** Purpose: Shares signup and login validation between the forms and the server. */

export type Credentials = { email: string; password: string };
export type Signup = Credentials & { name: string };
export type Validation<T> = { ok: true; value: T } | { ok: false; message: string; field?: string };

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export function validateEmail(input: unknown): Validation<string> {
  if (typeof input !== "string" || input.length > 320) return { ok: false, message: "Enter a valid email address." };
  const email = normalizeEmail(input);
  const [local, domain, extra] = email.split("@");
  if (!local || local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..") ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || extra !== undefined || !domain || domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)) {
    return { ok: false, message: "Enter a valid email address." };
  }
  return { ok: true, value: email };
}

export function validateCurrentPassword(password: unknown): password is string {
  return typeof password === "string" && password.length > 0 && password.length <= 256;
}

export function validateNewPassword(password: unknown, confirmation: unknown): Validation<string> {
  if (!validateCurrentPassword(password) || [...password].length < 15) {
    return { ok: false, field: "password", message: "Use a password between 15 and 256 characters." };
  }
  if (confirmation !== password) return { ok: false, field: "confirmPassword", message: "The passwords must match." };
  return { ok: true, value: password };
}

export function validateName(name: unknown): Validation<string> {
  if (typeof name !== "string" || name.length > 100 || !name.trim() || /[\u0000-\u001f\u007f]/.test(name)) {
    return { ok: false, message: "Enter your full name, up to 100 characters." };
  }
  return { ok: true, value: name.trim() };
}

export function validateCredentials(input: unknown): Validation<Credentials> {
  if (!input || typeof input !== "object" || !("email" in input) || !("password" in input)) {
    return { ok: false, message: "Enter a valid email and password." };
  }
  const email = validateEmail(input.email);
  if (!email.ok) return { ...email, field: "email" };
  if (!validateCurrentPassword(input.password)) return { ok: false, field: "password", message: "Enter a password of up to 256 characters." };
  return { ok: true, value: { email: email.value, password: input.password } };
}

export function validateSignup(input: unknown): Validation<Signup> {
  const result = validateCredentials(input);
  if (!result.ok) return result;
  const fields = input as Record<string, unknown>;
  const name = validateName(fields.name);
  if (!name.ok) return { ...name, field: "name" };
  const password = validateNewPassword(result.value.password, fields.confirmPassword);
  if (!password.ok) return password;
  return { ok: true, value: { ...result.value, name: name.value } };
}
