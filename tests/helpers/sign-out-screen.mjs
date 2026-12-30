import { waitUntil } from "./garden-route.mjs";
import { findAll } from "./min-dom.mjs";

const QUIET_ROUNDS = 20;

export const SIGN_OUT = "この端末からログアウト";
export const SIGNED_OUT_MESSAGE = "ログアウトしました。";

export const respondJson = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const rejected = (status, code) => respondJson(status, { code, message: "この操作はできません。", request_id: "sign-out" });
export const unauthorized = () => rejected(401, "VERIFIED_SESSION_REQUIRED");
export const signedOut = () => respondJson(200, { status: "signed_out" });

export const settle = () => waitUntil(() => false, { attempts: QUIET_ROUNDS });
export const byRole = (container, role) => findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
export const buttons = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name);
