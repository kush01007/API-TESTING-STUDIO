/**
 * Purpose: Protects a fake admin orders route with sandbox credentials and one intentional permission error.
 */

import type { RequestHandler } from "express";

type SandboxRole = "admin" | "viewer" | "expired";

// These fixtures are only for the local sandbox. No account or real order data is involved.
const roles: SandboxRole[] = ["admin", "viewer", "expired"];
const authorization = new Map<string, SandboxRole>();
const apiKeys = new Map<string, SandboxRole>();
for (const role of roles) {
  authorization.set(`Bearer sandbox-${role}-token`, role);
  const basic = Buffer.from(`sandbox-${role}:sandbox-${role}-pass`).toString("base64");
  authorization.set(`Basic ${basic}`, role);
  apiKeys.set(`sandbox-${role}-key`, role);
}

export const authenticateOrders: RequestHandler = (req, res, next) => {
  const header = req.get("Authorization");
  const keyHeader = req.get("x-sandbox-api-key");
  const keyQuery = req.query.api_key;
  const supplied = [header, keyHeader, keyQuery].filter((value) => value !== undefined).length;
  if (supplied === 0) {
    res.status(401).json({ message: "Credentials required" });
    return;
  }

  const key = keyHeader ?? keyQuery;
  const role = header !== undefined ? authorization.get(header) : typeof key === "string" ? apiKeys.get(key) : undefined;
  if (supplied !== 1 || !role) {
    res.status(401).json({ message: "Invalid credentials" });
    return;
  }
  if (role === "expired") {
    res.status(401).json({ message: "Credentials expired" });
    return;
  }

  res.locals.role = role;
  next();
};

export const requireOrdersAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.role !== "admin") {
    // Intentional authorization bug: authenticated viewers are denied with 401 instead of 403.
    res.status(401).json({ message: "Insufficient permissions" });
    return;
  }
  next();
};

export const listAdminOrders: RequestHandler = (_req, res) => {
  res.status(200).json({ orders: [{ id: "sandbox-order-1", status: "pending" }] });
};
