import assert from "node:assert/strict";
import React from "../../../apps/client/node_modules/react/index.js";
import {renderToString} from "../../../apps/client/node_modules/react-dom/server.node.js";
import {createServer} from "../../../apps/client/node_modules/vite/dist/node/index.js";
import {fileURLToPath} from "node:url";
const server=await createServer({configFile:false,root:fileURLToPath(new URL("../../../apps/client",import.meta.url)),server:{middlewareMode:true},appType:"custom"});
try{
  const {useGardens,useDisplayedGardenChoice}=await server.ssrLoadModule("/app/garden-hooks.ts");
  const before=globalThis.fetch;let fetches=0;globalThis.fetch=()=>{fetches+=1;throw Error("SSR must not fetch");};
  try{const html=renderToString(React.createElement(()=>{const gardens=useGardens({identityKey:"ssr-user"});const prepare=useDisplayedGardenChoice(gardens,gardens.state,{key:"ssr",pathname:"/",search:"",hash:""});assert.equal(gardens.state.kind,"loading");assert.equal(prepare("garden-a"),null);assert.equal(gardens.prepareChoice("garden-a","garden-b"),null);return React.createElement("p",null,"SSR loading");}));assert.equal(html,"<p>SSR loading</p>");assert.equal(fetches,0);console.log(JSON.stringify({html,fetches,window:typeof window,storageAccessed:false}));}
  finally{globalThis.fetch=before;}
}finally{await server.close();}
