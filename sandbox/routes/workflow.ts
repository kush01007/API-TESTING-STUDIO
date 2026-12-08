/**
 * Purpose: Provides fake login, product, and in-memory order handlers for the local chain demo.
 */

import type { RequestHandler } from "express";

const token = "sandbox-chain-token";
const products = [{ id: 101, name: "Desk lamp" }, { id: 102, name: "Notebook" }];
const orders = new Map<number, { id: number; productId: number; quantity: number }>();
let nextOrderId = 1;

export const login: RequestHandler = (req, res) => {
  if (req.body?.username !== "sandbox-workflow" || req.body?.password !== "sandbox-workflow-pass") {
    res.status(401).json({ message: "Invalid sandbox login" });
    return;
  }
  res.json({ token });
};

export const listProducts: RequestHandler = (_req, res) => {
  res.json({ products });
};

export const authenticateWorkflow: RequestHandler = (req, res, next) => {
  if (req.get("Authorization") !== `Bearer ${token}`) {
    res.status(401).json({ message: "A workflow login token is required" });
    return;
  }
  next();
};

export const createOrder: RequestHandler = (req, res) => {
  const { productId, quantity } = req.body ?? {};
  if (!products.some((product) => product.id === productId) || !Number.isInteger(quantity) || quantity < 1) {
    res.status(400).json({ message: "Supply a known numeric product ID and a positive quantity" });
    return;
  }

  const order = { id: nextOrderId++, productId, quantity };
  // Bound the demo state even when the sandbox stays open across many runs.
  const oldest = orders.keys().next().value;
  if (orders.size >= 100 && oldest !== undefined) orders.delete(oldest);
  orders.set(order.id, order);
  res.setHeader("Location", `/api/orders/${order.id}`);
  res.status(201).json(order);
};

export const getOrder: RequestHandler = (req, res) => {
  const id = req.params.id;
  const order = typeof id === "string" && /^[1-9]\d*$/.test(id) ? orders.get(Number(id)) : undefined;
  if (!order) {
    res.status(404).json({ message: "Order not found" });
    return;
  }
  res.json(order);
};
