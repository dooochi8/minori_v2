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
const { acceptedInvitationMessage } = await import("../apps/client/dist/types/app/invitations/acceptance-view.js");
const { act, renderRoute, waitUntil } = await import("./helpers/garden-route.mjs");

const USER = { id: "invitee-1", name: "招待された職員", email: "invitee@example.com" };
const GARDEN = { id: "garden-1", name: "ひまわり園", slug: "himawari", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } };
const OTHER_GARDEN = { id: "garden-0", name: "先に所属していた園", slug: "earlier", role: "admin", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } };
const ACCEPTED = { id: "invitation-1", organization_id: GARDEN.id };
const INVITATION_PATH = "/invitation/invitation-1";
const EMPTY_LABEL = GARDEN_NOTICE_COPY.empty.label;
const ANY_NOTICE_LABELS = Object.values(GARDEN_NOTICE_COPY).map((copy) => copy.label);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function server(acceptAnswer, answerGardens) {
  const state = { member: false, gardenReads: 0, releaseReload: null };
  const fetchImpl = async (input, init) => {
    const url = requestUrl(input);
    if (url.includes("/api/auth/get-session")) return json({ status: "authenticated", user: USER });
    if (url.endsWith("/accept") && init?.method === "POST") {
      return acceptAnswer(state);
    }
    if (url.includes("/api/v1/organizations")) {
      state.gardenReads += 1;
      return answerGardens(state);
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

function showsAcceptButton(container) {
  return button(container, "招待を受け入れる") !== null && container.textContent.includes(EMPTY_LABEL);
}

function joinedGardens(state) {
  return json({ userId: USER.id, organizations: state.member ? [GARDEN] : [] });
}

function heldReload(state, answer) {
  return new Promise((resolve) => { state.releaseReload = () => resolve(answer()); });
}

function acceptedMessage(container) {
  return findAll(container, (node) => node.getAttribute("class")?.includes("form-message--accepted") === true)[0]?.textContent ?? null;
}

async function acceptThroughScreen(acceptAnswer, settled, { answerGardens = joinedGardens, isReady = showsAcceptButton } = {}) {
  const original = { fetch: globalThis.fetch, location: window.location, history: window.history };
  const { state, fetchImpl } = server(acceptAnswer, answerGardens);
  globalThis.fetch = fetchImpl;
  openInvitationLink();
  const view = await renderRoute(Invitation, INVITATION_PATH, (node) => isReady(node) && gardensSettled(node), { path: "/invitation/:invitationId" });
  try {
    assert.equal(view.ready, true, `受け入れ前の画面が出ない: ${view.container.textContent.slice(0, 300)}`);
    await act(async () => {
      button(view.container, "招待を受け入れる").dispatchEvent(new MinEvent("click", { bubbles: true }));
    });
    const messages = [];
    const reached = await waitUntil(() => {
      const message = acceptedMessage(view.container);
      if (message !== null && message !== messages.at(-1)) {
        messages.push(message);
        state.releaseReload?.();
      }
      return settled(view.container.textContent, state, view.container);
    });
    return { text: view.container.textContent, messages, reached, state };
  } finally {
    view.unmount();
    globalThis.fetch = original.fetch;
    window.location = original.location;
    window.history = original.history;
  }
}

test("招待を受け入れた直後は園の一覧を読み直し、「所属する園がありません」を消して招待元の園の名前を出す", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json(ACCEPTED); },
    (text, state, container) => state.gardenReads === 2 && gardensSettled(container) && text.includes("に参加しました"),
  );
  assert.equal(result.reached, true, `受け入れ後に園の一覧を読み直さない: ${result.text.slice(0, 400)}`);
  assert.deepEqual(ANY_NOTICE_LABELS.filter((label) => result.text.includes(label)), [], result.text.slice(0, 400));
  assert.equal(result.messages.at(-1), "「ひまわり園」に参加しました。");
});

test("ほかの園に先に所属していると、読み直しの間は受け入れ完了だけを伝え、選んでいる園ではなく招待元の園の名前を出す", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json(ACCEPTED); },
    (text, state, container) => state.gardenReads === 2 && acceptedMessage(container)?.includes("に参加しました") === true,
    {
      answerGardens: (state) => state.member
        ? heldReload(state, () => json({ userId: USER.id, organizations: [OTHER_GARDEN, GARDEN] }))
        : json({ userId: USER.id, organizations: [OTHER_GARDEN] }),
      isReady: (container) => button(container, "招待を受け入れる") !== null,
    },
  );
  assert.equal(result.reached, true, result.text.slice(0, 400));
  assert.deepEqual(result.messages, ["招待を受け入れました。", "「ひまわり園」に参加しました。"]);
});

test("園の一覧を読み直している間だけ「更新しています」と出し、失敗したら名前なしで受け入れ完了を伝える", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json(ACCEPTED); },
    (text) => text.includes(GARDEN_NOTICE_COPY.failed.label),
    {
      answerGardens: (state) => state.member ? heldReload(state, () => json({}, 500)) : joinedGardens(state),
    },
  );
  assert.equal(result.reached, true, result.text.slice(0, 400));
  assert.deepEqual(result.messages, ["招待を受け入れました。園の所属を更新しています。", "招待を受け入れました。"]);
});

test("受け入れ完了の文は、招待元の園が一覧で見つかったときだけ園の名前を出す", () => {
  const ready = { kind: "ready", gardens: [OTHER_GARDEN, GARDEN], selectedGardenId: OTHER_GARDEN.id };
  const cases = [
    [{ kind: "loading" }, GARDEN.id, "招待を受け入れました。園の所属を更新しています。"],
    [ready, GARDEN.id, "「ひまわり園」に参加しました。"],
    [ready, "garden-9", "招待を受け入れました。"],
    [ready, null, "招待を受け入れました。"],
    [{ kind: "empty" }, GARDEN.id, "招待を受け入れました。"],
    [{ kind: "failed", message: "失敗" }, GARDEN.id, "招待を受け入れました。"],
    [{ kind: "unconnected" }, GARDEN.id, "招待を受け入れました。"],
  ];
  for (const [gardens, organizationId, expected] of cases) {
    assert.equal(acceptedInvitationMessage(gardens, organizationId), expected, `${gardens.kind} / ${organizationId}`);
  }
});

test("すでに参加済みと返った招待でも園の一覧を読み直し、所属がないと言わない", async () => {
  const result = await acceptThroughScreen(
    (state) => { state.member = true; return json({ code: "INVITATION_CONFLICT", state: "already_member" }, 409); },
    (text, state, container) => gardensSettled(container) && text.includes("この園にはすでに参加しています。") && state.gardenReads === 2,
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

test("招待を受け付けられなかったら理由を出し、「もう一度確認する」で同じ招待を送り直す", async () => {
  let attempts = 0;
  let retried = false;
  const result = await acceptThroughScreen(
    (state) => {
      attempts += 1;
      if (attempts === 1) return json({ code: "INTERNAL_ERROR" }, 500);
      state.member = true;
      return json(ACCEPTED);
    },
    (text, _state, container) => {
      const retry = button(container, "もう一度確認する");
      if (retry !== null && !retried) {
        retried = true;
        assert.ok(text.includes("招待を受け付けられませんでした。接続を確認して再度お試しください。"));
        act(() => { retry.dispatchEvent(new MinEvent("click", { bubbles: true })); });
      }
      return text.includes("「ひまわり園」に参加しました。");
    },
  );
  assert.equal(result.reached, true, result.text.slice(0, 400));
  assert.equal(attempts, 2);
});
