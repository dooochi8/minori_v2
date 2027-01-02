import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const clientPackage = new URL("../../apps/client/package.json", import.meta.url);

export const clientRoot = fileURLToPath(new URL("./", clientPackage));
export const loadClientVite = () => import(pathToFileURL(createRequire(clientPackage).resolve("vite")).href);
