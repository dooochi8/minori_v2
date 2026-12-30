import { waitUntil } from "./garden-route.mjs";
import { json } from "./text-app-server.mjs";

const QUIET_ROUNDS = 20;

export const SIGN_OUT = "この端末からログアウト";
export const SIGNED_OUT_MESSAGE = "ログアウトしました。";

export const rejected = (status, code) => json({ code, message: "この操作はできません。", request_id: "sign-out" }, status);
export const unauthorized = () => rejected(401, "VERIFIED_SESSION_REQUIRED");
export const signedOut = () => json({ status: "signed_out" });

export const settle = () => waitUntil(() => false, { attempts: QUIET_ROUNDS });
