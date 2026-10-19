import React, { Suspense, startTransition, useEffect, useLayoutEffect, useState } from "../../../apps/client/node_modules/react/index.js";
import { createRoot } from "../../../apps/client/node_modules/react-dom/client.js";
import { flushSync } from "../../../apps/client/node_modules/react-dom/index.js";
import { useDisplayedGardenChoice, useGardens } from "../../../apps/client/app/garden-hooks";
import { gardenSelection } from "../../../apps/client/app/garden-selection";

const never = new Promise(() => {});
function BeforeLayout({ prepare }) {
  useLayoutEffect(() => { window.beforeLayout = { created: prepare("audit378-garden-a") !== null, oldCurrent: window.heldChoice?.isCurrent() ?? null }; });
  return null;
}

function Probe() {
  const [identity, setIdentity] = useState(new URLSearchParams(location.search).get("userId") ?? "");
  const [enabled, setEnabled] = useState(true);
  const [displayedId, setDisplayedId] = useState("audit378-garden-b");
  const [committedLocation, setLocation] = useState({key:"initial",pathname:"/ai/mail",search:"?keep=378&runId=synthetic-scope&organizationId=audit378-garden-b",hash:"#scope"});
  const [suspended, setSuspended] = useState(false);
  const gardens = useGardens({ enabled, identityKey: identity });
  const displayed = gardens.state.kind === "ready" ? {...gardens.state,selectedGardenId:displayedId} : gardens.state;
  const prepare = useDisplayedGardenChoice(gardens, displayed, committedLocation);
  useEffect(() => {
    const onPop = () => setLocation({key:history.state?.key ?? "probe-pop",pathname:location.pathname,search:location.search,hash:location.hash});
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useLayoutEffect(() => {
    window.choiceProbe = {gardens,displayed,prepare,setIdentity,setEnabled,setDisplayedId,setLocation,committedLocation,
      invalidate:()=>gardenSelection.clear(identity),activate:()=>gardenSelection.activate(identity),
      suspendLocation(next){startTransition(()=>{setLocation(next);setSuspended(true);});},
      abortLocation(){flushSync(()=>{setLocation(committedLocation);setSuspended(false);});},
      suspendIdentity(next){startTransition(()=>{setIdentity(next);setSuspended(true);});},
      abortIdentity(){flushSync(()=>{setIdentity(identity);setSuspended(false);});},
      commitLegacy:()=>gardens.choose("audit378-garden-a")};
    window.afterLayout = { oldCurrent:window.heldChoice?.isCurrent() ?? null };
  });
  window.renderScope = {suspended,location:committedLocation};
  window.renderFactory = prepare;
  if (suspended) throw never;
  return <><BeforeLayout prepare={prepare}/><h1>表示園の要求・隔離検査</h1><pre id="state">{JSON.stringify({internal:gardens.state,displayed,committedLocation})}</pre><button onClick={()=>{const request=prepare("audit378-garden-a");window.lastCommit=request?.commit() ?? false;}}>表示BからAを明示確定</button></>;
}
function Harness(){const [mounted,setMounted]=useState(true);window.mountProbe=setMounted;return <Suspense fallback={<p>保留</p>}>{mounted?<Probe/>:<p>unmounted</p>}</Suspense>;}
createRoot(document.getElementById("root")).render(<Harness />);
