/**
 * Purpose: Defines the four-step sandbox workflow that the chain builder can load for review.
 */

import type { WorkflowConfig } from "@/engine/types/workflow.types";
import { SANDBOX_ORIGIN } from "./playground-config";

export const sandboxWorkflow: WorkflowConfig = {
  timeoutMs: 30_000,
  steps: [
    { id: "login", name: "Log in", request: {
      url: `${SANDBOX_ORIGIN}/api/login`, method: "POST",
      body: { username: "sandbox-workflow", password: "sandbox-workflow-pass" },
    }, assertions: [{ type: "status", expected: 200 }], extract: [{ name: "token", path: "body.token", sensitive: true }] },
    { id: "products", name: "List products", request: { url: `${SANDBOX_ORIGIN}/api/products`, method: "GET" },
      assertions: [{ type: "status", expected: 200 }], extract: [{ name: "productId", path: "body.products.0.id" }] },
    { id: "create", name: "Create order", request: {
      url: `${SANDBOX_ORIGIN}/api/orders`, method: "POST", auth: { type: "bearer", token: "{{token}}" },
      body: { productId: "{{productId}}", quantity: 1 },
    }, assertions: [{ type: "status", expected: 201 }], extract: [{ name: "orderId", path: "body.id" }] },
    { id: "read", name: "Read order", request: {
      url: `${SANDBOX_ORIGIN}/api/orders/{{orderId}}`, method: "GET", auth: { type: "bearer", token: "{{token}}" },
    }, assertions: [{ type: "status", expected: 200 }, { type: "type", path: ["id"], expected: "number" }] },
  ],
};
