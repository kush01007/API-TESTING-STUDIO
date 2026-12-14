/**
 * Purpose: Starts the development-only deliberately buggy REST API server for engine verification.
 */

import express, { type ErrorRequestHandler } from "express";
import { handleRegister } from "./routes/auth";
import { authenticateOrders, listAdminOrders, requireOrdersAdmin } from "./routes/orders";
import { authenticateWorkflow, createOrder, getOrder, listProducts, login } from "./routes/workflow";
import { getRegressionProduct, setRegressionVersion } from "./routes/regression";
import { clientFixture, readFixtureBody } from "./routes/clientFixture";

const HOST = "127.0.0.1";
const PORT = 4000;

const app = express();
app.enable("case sensitive routing");
app.enable("strict routing");
app.disable("x-powered-by");
app.disable("etag");

// The native sandbox parsed every registration body and left JSON shape checks to the handler.
const parseJson = express.json({
  type: () => true,
  strict: false,
  limit: Infinity,
  verify: (_req, _res, buffer) => {
    // Express would otherwise parse a zero-byte body as an empty object.
    if (buffer.length === 0) throw new Error("Empty JSON body");
  },
});

const handleJsonError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  res.status(400).json({ message: "Request body must contain valid JSON" });
};

app.post("/api/register", parseJson, handleJsonError, handleRegister);
app.get("/api/admin/orders", authenticateOrders, requireOrdersAdmin, listAdminOrders);
app.post("/api/login", parseJson, handleJsonError, login);
app.get("/api/products", listProducts);
app.post("/api/orders", authenticateWorkflow, parseJson, handleJsonError, createOrder);
app.get("/api/orders/:id", authenticateWorkflow, getOrder);
app.get("/api/regression/product", getRegressionProduct);
app.post("/api/regression/version", parseJson, handleJsonError, setRegressionVersion);
app.all("/api/client-fixture/:value", readFixtureBody, handleJsonError, clientFixture);

app.use((_req, res) => {
  res.status(404).json({ message: "Route not found" });
});

app.listen(PORT, HOST, (error) => {
  if (error) throw error;
  console.log(`Sandbox server listening on http://${HOST}:${PORT}`);
});
