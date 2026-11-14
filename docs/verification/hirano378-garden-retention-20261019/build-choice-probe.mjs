import { build } from "../../../apps/client/node_modules/vite/dist/node/index.js";
import { fileURLToPath } from "node:url";
await build({configFile:false,resolve:{alias:{react:fileURLToPath(new URL("../../../apps/client/node_modules/react",import.meta.url))}},root:fileURLToPath(new URL("./",import.meta.url)),base:"/_garden-probe/",build:{outDir:"/private/tmp/hirano378-choice-contract-20261019/probe-build",emptyOutDir:false,rollupOptions:{input:fileURLToPath(new URL("./choice-probe.html",import.meta.url))}}});
