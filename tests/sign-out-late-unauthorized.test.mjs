import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");

const GARDEN = { id: "sign-out-garden", name: "検証つばき園", role: "owner", membership_status: "active", image_blocked: false };
const SIGNED_OUT_MESSAGE = "ログアウトしました。";
const QUIET_ROUNDS = 20;
const LATE_PATHS = ["/api/v1/consents", "/api/auth/two-factor/status", "/api/v1/organizations"];

const respondJson = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const unauthorized = () => respondJson(401, { code: "VERIFIED_SESSION_REQUIRED", message: "ログインが必要です。", request_id: "late-401" });
const byRole = (container, role) => findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const signOutButton = (container) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === "この端末からログアウト")[0];
const settle = () => waitUntil(() => false, { attempts: QUIET_ROUNDS });

function gate() {
  const { promise, resolve } = Promise.withResolvers();
  return { opened: promise, open: resolve };
}

async function openSettings(name, latePath, session) {
  const late = gate();
  const acknowledged = gate();
  const server = { signedOut: false, answeredLate: 0 };
  const view = await renderSignedInRoute(Settings, "/settings", { userId: `sign-out-${name}`, organizations: [GARDEN] },
    (node) => signOutButton(node) !== undefined, {
      respond: async (url) => {
        const { pathname } = new URL(url, "http://localhost");
        if (pathname === "/api/auth/sign-out") {
          server.signedOut = true;
          await acknowledged.opened;
          return respondJson(200, { status: "signed_out" });
        }
        if (pathname === latePath) {
          await late.opened;
          server.answeredLate += 1;
          return unauthorized();
        }
        if (server.signedOut && pathname === "/api/auth/get-session") return session();
        return undefined;
      },
    });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  await settle();
  return { ...view, late, acknowledged, server };
}

const ORDERS = {
  "ログアウトの応答より先に届く": async ({ late, acknowledged }) => {
    late.open();
    await settle();
    acknowledged.open();
  },
  "ログアウトの応答と同時に届く": async ({ late, acknowledged }) => {
    await act(async () => { acknowledged.open(); late.open(); });
  },
  "ログアウトの応答のすぐ後に届く": async ({ late, acknowledged }) => {
    await act(async () => { acknowledged.open(); });
    late.open();
  },
};
const SESSION_ANSWERS = {
  "確かめ直しは401": unauthorized,
  "確かめ直しは503": () => respondJson(503, {}),
};

for (const latePath of LATE_PATHS) {
  for (const [order, deliver] of Object.entries(ORDERS)) {
    for (const [answer, session] of Object.entries(SESSION_ANSWERS)) {
      test(`${latePath} の401が${order}（${answer}）ときも「${SIGNED_OUT_MESSAGE}」が残る`, async () => {
        const view = await openSettings(`${latePath}-${order}-${answer}`, latePath, session);
        await act(async () => { signOutButton(view.container).dispatchEvent(new MinEvent("click", { bubbles: true })); });
        assert.equal(await waitUntil(() => view.server.signedOut), true, "ログアウトの要求を送っていない");
        await deliver(view);
        await settle();
        assert.ok(view.server.answeredLate > 0, "遅れた401を返していない");
        assert.deepEqual(byRole(view.container, "status"), [SIGNED_OUT_MESSAGE], view.container.textContent.slice(0, 200));
        assert.deepEqual(byRole(view.container, "alert"), []);
        view.unmount();
      });
    }
  }
}
