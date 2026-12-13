/** Purpose: Defines the fictional project catalog and deterministic response fixtures. */

import type { HttpResponse } from "@/engine/types/response.types";
import type { JsonValue } from "@/engine/types/request.types";

export const views = ["projects", "apis", "testing", "regression", "workflows", "environments", "import", "workspace", "members", "invitations", "activity", "account", "authentication", "security", "sessions"] as const;
export type View = typeof views[number];
export type Scope = { workspace: string; project: string; view: View };
export type Pair = { name: string; value: string };
export type Draft = {
  name: string; method: string; url: string; body: string; headers: Pair[]; params: Pair[];
  auth: string; token: string; format: string; timeout: string;
};
export type SavedRequest = { id: string; draft: Draft; sample?: JsonValue };
export type Folder = { id: string; name: string; requests: SavedRequest[] };
export type Project = { id: string; workspace: string; name: string; description: string; folders: Folder[] };
export type Scenario = "success" | "rejected" | "timeout";
export type Reply = { kind: "empty" } | { kind: "error"; message: string } | { kind: "response"; response: HttpResponse };

export const workspaces = [
  { value: "northstar", label: "Northstar Labs" },
  { value: "personal", label: "Personal workspace" },
];

export function readScope(params: URLSearchParams): Scope {
  const workspace = workspaces.find((item) => item.value === params.get("workspace"))?.value ?? "northstar";
  return {
    workspace,
    project: params.get("project") ?? (workspace === "northstar" ? "commerce" : "scratch"),
    view: views.find((view) => view === params.get("view")) ?? "apis",
  };
}

export const emptyDraft: Draft = {
  name: "Untitled request", method: "GET", url: "", body: "", headers: [], params: [],
  auth: "none", token: "", format: "json", timeout: "10000",
};

const registration = {
  user: {
    id: "usr_2f84a9c1", email: "maya.chen@example.test", name: "Maya Chen",
    role: "customer", emailVerified: false, createdAt: "2026-06-18T09:41:22Z",
  },
  message: "Account created successfully",
};

function request(id: string, method: string, name: string, path: string, payload?: JsonValue, sample?: JsonValue): SavedRequest {
  return { id, sample, draft: {
    ...emptyDraft, name, method, url: "{{baseUrl}}/v1/" + path,
    body: payload ? JSON.stringify(payload, null, 2) : "",
    headers: payload ? [{ name: "Content-Type", value: "application/json" }, { name: "Accept", value: "application/json" }] : [{ name: "Accept", value: "application/json" }],
  } };
}

export const demoProjects: Project[] = [
  { id: "commerce", workspace: "northstar", name: "Commerce API", description: "Customer accounts, product catalog, orders and payments.", folders: [
    { id: "auth", name: "Authentication", requests: [
      request("register", "POST", "Register user", "auth/register", {
        name: "Maya Chen", email: "maya.chen@example.test", password: "preview-password", role: "customer", marketingOptIn: false,
      }, registration),
      request("login", "POST", "Login user", "auth/login", { email: "maya.chen@example.test", password: "preview-password" }, { userId: "usr_2f84a9c1", token: "[redacted demo token]", expiresIn: 3600 }),
      request("profile", "GET", "Get profile", "auth/profile", undefined, registration.user),
      request("reset", "POST", "Reset password", "auth/reset-password", { email: "maya.chen@example.test" }, { message: "Reset instructions queued" }),
    ] },
    { id: "products", name: "Products", requests: [
      request("products-list", "GET", "Get all products", "products", undefined, { items: [{ id: "prd_018", name: "Studio headphones", price: 12900, currency: "USD" }], total: 1 }),
      request("product", "GET", "Get product by ID", "products/:productId", undefined, { id: "prd_018", name: "Studio headphones", currency: "USD", price: 12900 }),
      request("product-create", "POST", "Create product", "products", { name: "Studio headphones", price: 12900 }),
      request("product-update", "PUT", "Update product", "products/:productId", { name: "Studio headphones" }),
      request("product-delete", "DELETE", "Delete product", "products/:productId"),
    ] },
    { id: "orders", name: "Orders", requests: [
      request("order-create", "POST", "Create order", "orders", { productId: "prd_018", quantity: 2 }, { id: "ord_612", state: "created" }),
      request("orders-list", "GET", "Get orders", "orders", undefined, { items: [{ id: "ord_104", state: "paid", total: 25800 }], total: 1 }),
      request("order", "GET", "Get order by ID", "orders/:orderId"),
    ] },
    { id: "payments", name: "Payments", requests: [
      request("payment-create", "POST", "Create payment", "payments", { orderId: "ord_104", amount: 25800, currency: "USD" }),
      request("payment-verify", "POST", "Verify payment", "payments/verify", { paymentId: "pay_188" }),
    ] },
  ] },
  { id: "fulfillment", workspace: "northstar", name: "Fulfillment API", description: "Shipment tracking and inventory availability.", folders: [
    { id: "shipments", name: "Shipments", requests: [request("tracking", "GET", "Track shipment", "shipments/:shipmentId", undefined, { status: "in_transit", carrier: "Northstar Ground" })] },
    { id: "stock", name: "Inventory", requests: [request("inventory", "GET", "Get stock levels", "inventory", undefined, { available: 48, reserved: 7 })] },
  ] },
  { id: "events", workspace: "northstar", name: "Webhooks", description: "Subscription lifecycle and event delivery.", folders: [
    { id: "hooks", name: "Subscriptions", requests: [request("subscribe", "POST", "Create subscription", "webhooks", { event: "order.paid", callback: "https://listener.example.test" })] },
  ] },
  { id: "scratch", workspace: "personal", name: "API Scratchpad", description: "A private space for trying request drafts.", folders: [] },
];

export const defaultTabs = ["register", "products-list", "login", "orders-list"];
export type EnvironmentVariable = { id: string; name: string; value: string; enabled: boolean; type: "text" | "secret"; configured?: boolean };
export type Environment = { value: string; label: string; host: string; tone: string; variables?: EnvironmentVariable[] };
export const environments: Environment[] = [
  { value: "local", label: "Local development", host: "http://localhost:4000", tone: "positive" },
  { value: "staging", label: "Staging", host: "https://staging.api.example.test", tone: "warning" },
  { value: "production", label: "Production", host: "https://api.example.test", tone: "accent" },
];

export function fixture(draft: Draft, saved?: SavedRequest, scenario: Scenario = "success"): Reply {
  if (!draft.url.trim()) return { kind: "error", message: "Enter a URL before sending the request." };
  if (draft.format === "json" && draft.body.trim()) {
    try { JSON.parse(draft.body); }
    catch { return { kind: "error", message: "The request body contains invalid JSON. Correct it and try again." }; }
  }
  const durationMs = scenario === "rejected" ? 91 : draft.method === "POST" ? 124 : 86;
  if (scenario === "timeout" || durationMs > Number(draft.timeout)) {
    return { kind: "error", message: "The simulated server took too long to respond. Check the request timeout and try again." };
  }
  return { kind: "response", response: {
    kind: "response",
    statusCode: scenario === "rejected" ? 422 : draft.method === "POST" && saved?.id !== "login" ? 201 : 200,
    durationMs,
    headers: [
      ["content-type", "application/json; charset=utf-8"],
      ["x-request-id", "req_9e31f0a8"],
      ["cache-control", "no-store"],
      ["x-content-type-options", "nosniff"],
    ],
    body: scenario === "rejected" ? { error: "VALIDATION_ERROR", message: "The request failed the simulated validation check." }
      : saved?.sample ?? { success: true, request: draft.name, message: "Demonstration response" },
    bodyFormat: "json",
  } };
}

export const statusNames: Record<number, string> = { 200: "OK", 201: "Created", 422: "Unprocessable Content" };
