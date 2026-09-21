import { createHealthResponse } from "@minori/contracts";
import { Hono } from "hono";

export const app = new Hono();

app.get("/api/health", (context) => context.json(createHealthResponse()));

export default app;
