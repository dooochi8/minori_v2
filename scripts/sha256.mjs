import { createHash } from "node:crypto";

export const sha256Hex = (content) => createHash("sha256").update(content).digest("hex");
