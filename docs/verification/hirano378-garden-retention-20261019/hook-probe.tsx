import React, { useState } from "../../../apps/client/node_modules/react/index.js";
import { createRoot } from "../../../apps/client/node_modules/react-dom/client.js";
import { useGardens } from "../../../apps/client/app/garden-hooks";

function Probe() {
  const [identity, setIdentity] = useState(new URLSearchParams(location.search).get("userId") ?? "");
  const [enabled, setEnabled] = useState(true);
  const gardens = useGardens({ enabled, identityKey: identity });
  window.gardenProbe = { ...gardens, setIdentity, setEnabled };
  return <pre id="state">{JSON.stringify(gardens.state)}</pre>;
}
createRoot(document.getElementById("root")).render(<Probe />);
