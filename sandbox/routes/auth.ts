/**
 * Purpose: Defines development-only authentication routes with intentional edge-case bugs for testing.
 */

import type { Request, Response } from "express";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function handleRegister(req: Request, res: Response): void {
  const payload: unknown = req.body;

  if (payload === undefined) {
    res.status(400).json({ message: "Request body must contain valid JSON" });
    return;
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    res.status(400).json({ message: "Request body must be a JSON object" });
    return;
  }

  const { email, password } = payload as Record<string, unknown>;

  if (email === undefined) {
    // Intentional bug: A missing email returns 500 instead of 400.
    res.status(500).json({ message: "Email is required" });
    return;
  }

  if (typeof email !== "string" || !EMAIL_PATTERN.test(email)) {
    res.status(400).json({ message: "Invalid email format" });
    return;
  }

  if (typeof password !== "string") {
    res.status(400).json({ message: "Password must be a string" });
    return;
  }

  // Intentional bug: An empty password reaches the success response (201).
  res.status(201).json({ message: "Sandbox registration accepted" });
}
