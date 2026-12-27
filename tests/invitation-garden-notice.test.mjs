import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom, findAll, MinEvent } from "./helpers/min-dom.mjs";
import { requestUrl } from "./helpers/request-url.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
const { default: Invitation } = await import("../apps/client/dist/types/app/routes/invitation.js");
const { GARDEN_NOTICE_COPY } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { act, renderRoute, waitUntil } = await import("./helpers/garden-route.mjs");

const USER = { id: "invitee-1", name: "招待された職員", email: "invitee@example.com" };
const GARDEN = { id: "garden-1", name: "ひまわり園", slug: "himawari", role: "member", suspendedFeatureIds: [] };
const INVITATION_PATH = "/invitation/invitation-1";
const EMPTY_LABEL = GARDEN_NOTICE_COPY.empty.label;
const ANY_NOTICE_LABELS = Object.values(GARDEN_NOTICE_COPY).map((copy) => copy.label);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function server(acceptAnswer) {
  const state = { member: false, gardenReads: 0 };
  const fetchImpl = async (input, init) => {
    const url = requestUrl(input);
    if (url.includes("/api/auth/get-session")) return json({ status: "authenticated", user: USER });
    if (url.endsWith("/accept") && init?.method === "POST") {
      return acceptAnswer(state);
    }
    if (url.includes("/api/v1/organizations")) {
      state.gardenReads += 1;
      return json({ userId: USER.id, organizations: state.member ? [GARDEN] : [] });
    }
    return new Response("missing", { status: 404 });
  };
  return { state, fetchImpl };
}

function openInvitationLink() {
  window.location = { href: `http://localhost${INVITATION_PATH}#token=raw-token`, pathname: INVITATION_PATH, search: "", hash: "#token=raw-token" };
  window.history = {
    state: { key: "invitation-entry" },
    replaceState(state, _title, url) {
      this.state = state;
      window.location = { ...window.location, href: `http://localhost${url}`, hash: "" };
    },
  };
}

function gardensSettled(container) {
  const navigations = findAll(container, (node) => node.tagName === "NAV" && node.getAttribute("aria-busy") !== null);
  return navigations.length > 0 && navigations.every((node) => String(node.getAttribute("aria-busy")) === "false");
}

function button(container, label) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0] ?? null;
}

async function acceptThroughScreen(acceptAnswer, settled) {
  const original = { fetch: globalThis.fetch, location: window.location, history: window.history };
  const { state, fetchImpl } = server(acceptAnswer);
  globalThis.fetch = fetchImpl;
  openInvitationLink();
  const view = await renderRoute(Invitation, INVITATION_PATH, (node) =>
    button(node, "招待を受け入れる") !== null && node.textContent.includes(EMPTY_LABEL), { path: "/invitation/:invitationId" });
  try {
    assert.equal(view.ready, true, `受け入れ前の画面が出ない: ${view.container.textContent.slice(0, 300)}`);
    await act(async () => {
      button(view.container, "招待を受け入れる").dispatchEvent(new MinEvent("click", { bubbles: true }));
    });
    const reached = await waitUntil(() => gardensSettled(view.container) && settled(view.container.textContent, state));
    return { text: view.container.textContent, reached, state };
  } finally {
    view.unmount();
    globalThis.fetch = original.fetch;
    window.location = original.location;
    window.history = original.history;
  }
}

test("招待を受け入れた直後は園の一覧を読み直し、「所属する園がありません」を消す", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json({ id: "invitation-1" }); },
    (text, state) => text.includes("招待を受け入れました") && state.gardenReads === 2,
  );
  assert.equal(result.reached, true, `受け入れ後に園の一覧を読み直さない: ${result.text.slice(0, 400)}`);
  assert.deepEqual(ANY_NOTICE_LABELS.filter((label) => result.text.includes(label)), [], result.text.slice(0, 400));
});

test("すでに参加済みと返った招待でも園の一覧を読み直し、所属がないと言わない", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json({ code: "INVITATION_CONFLICT", state: "already_member" }, 409); },
    (text, state) => text.includes("この園にはすでに参加しています。") && state.gardenReads === 2,
  );
  assert.equal(result.reached, true, `参加済みの案内で園の一覧を読み直さない: ${result.text.slice(0, 400)}`);
  assert.deepEqual(ANY_NOTICE_LABELS.filter((label) => result.text.includes(label)), [], result.text.slice(0, 400));
});

test("期限切れの招待では所属が変わらないので、園の一覧を読み直さない", async () => {
  const result = await acceptThroughScreen(
    () => json({ code: "INVITATION_CONFLICT", state: "expired" }, 409),
    (text) => text.includes("この招待の期限が切れています。"),
  );
  assert.equal(result.reached, true, result.text.slice(0, 400));
  assert.equal(result.text.includes(EMPTY_LABEL), true);
  assert.equal(result.state.gardenReads, 1);
});
