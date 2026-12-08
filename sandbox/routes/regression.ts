/**
 * Purpose: Serves two versions of a fake product at the same URL for regression checks.
 */

import type { RequestHandler } from "express";

let version: "baseline" | "modified" = "baseline";

export const getRegressionProduct: RequestHandler = (_req, res) => {
  res.json(version === "baseline"
    ? { id: 101, name: "Perfume", price: 599, stock: 20 }
    : { id: 101, name: "Perfume", price: "599", category: "Fragrance" });
};

export const setRegressionVersion: RequestHandler = (req, res) => {
  const requested: unknown = req.body?.version;
  if (requested !== "baseline" && requested !== "modified") {
    res.status(400).json({ message: "Version must be baseline or modified." });
    return;
  }
  version = requested;
  res.json({ version });
};
