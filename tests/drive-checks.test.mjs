import assert from "node:assert/strict";
import test from "node:test";

import { COUNTED_ACTIONS, COUNTED_CHECKS, playScenario } from "../scripts/drive-checks.mjs";

const EXPECTED_ACTIONS = {
  page: ["goto", "reload", "goBack", "goForward", "setViewportSize", "setContent", "emulateMedia", "click", "dblclick", "tap", "hover", "dragAndDrop", "focus", "fill", "type", "press", "check", "uncheck", "setChecked", "selectOption", "setInputFiles", "dispatchEvent"],
  locator: ["click", "dblclick", "tap", "hover", "dragTo", "drop", "focus", "blur", "fill", "type", "pressSequentially", "press", "check", "uncheck", "setChecked", "selectOption", "selectText", "setInputFiles", "clear", "dispatchEvent"],
  keyboard: ["down", "up", "press", "type", "insertText"],
  mouse: ["click", "dblclick", "down", "up", "move", "wheel"],
  touchscreen: ["tap"],
};
const EXPECTED_CHECKS = { page: ["waitForURL", "waitForFunction"], locator: ["waitFor", "waitForFunction"] };

const echo = (name) => async function fakeMethod(...args) {
  return [name, this.label, ...args].join(" ");
};

class FakeLocator {
  constructor(owner, selector) {
    this.owner = owner;
    this.label = selector;
  }

  page() {
    return this.owner;
  }
}
for (const name of [...EXPECTED_ACTIONS.locator, ...EXPECTED_CHECKS.locator, "scrollIntoViewIfNeeded"]) FakeLocator.prototype[name] = echo(name);
FakeLocator.prototype.waitFor = async function waitFor({ state = "visible", until = null } = {}) {
  if (state === "never") throw new Error(`timeout ${this.label}`);
  await until;
  return `waitFor ${this.label} ${state}`;
};

class FakeInput {
  constructor(label) {
    this.label = label;
  }
}
for (const name of [...EXPECTED_ACTIONS.keyboard, ...EXPECTED_ACTIONS.mouse, ...EXPECTED_ACTIONS.touchscreen]) FakeInput.prototype[name] = echo(name);

class FakePage {
  constructor(label = "/") {
    this.label = label;
    this.keyboard = new FakeInput("keyboard");
    this.mouse = new FakeInput("mouse");
    this.touchscreen = new FakeInput("touchscreen");
  }

  locator(selector) {
    return new FakeLocator(this, selector);
  }

  async waitForResponse() {
    return "response";
  }
}
for (const name of [...EXPECTED_ACTIONS.page, ...EXPECTED_CHECKS.page]) FakePage.prototype[name] = echo(name);

const fakePage = (label) => new FakePage(label);

function recorder() {
  const steps = [];
  return { steps, capture: (name, options, checks) => steps.push({ name, options, checks }) };
}

test("step の前に判定が1つもなければ step 名つきで失敗にし、判定があれば数えた回数を capture に渡す", async () => {
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(fakePage(), {
    capture,
    run: async ({ step, expect }) => {
      expect(true, "通る");
      expect(true, "通る");
      await step("2つ確かめた画面", { screen: "home" });
      await step("続けて撮っただけの画面", { screen: "home" });
    },
  }), /^Error: step「続けて撮っただけの画面」の前に、この画面を確かめた判定が1つもない/u);
  assert.deepEqual(steps, [{ name: "2つ確かめた画面", options: { screen: "home" }, checks: 2 }]);
});

test("最初の step の前に判定がなくても失敗にする", async () => {
  await assert.rejects(playScenario(fakePage(), {
    capture: () => assert.fail("撮らない"),
    run: async ({ step }) => step("home › 最初の画面", {}),
  }), /step「home › 最初の画面」の前に/u);
});

test("expect は数えたうえで、偽なら止める", async () => {
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(fakePage(), {
    capture,
    run: async ({ step, expect }) => {
      expect(true, "通る");
      await step("確かめた画面", {});
      expect(false, "401 のはず");
    },
  }), /^Error: 401 のはず$/u);
  assert.equal(steps.length, 1);
});

test("操作と判定として数える一覧は決めたとおり", () => {
  assert.deepEqual(COUNTED_ACTIONS, EXPECTED_ACTIONS);
  assert.deepEqual(COUNTED_CHECKS, EXPECTED_CHECKS);
});

const ACT = {
  page: (page, name) => page[name](),
  locator: (page, name) => page.locator("button")[name](),
  keyboard: (page, name) => page.keyboard[name](),
  mouse: (page, name) => page.mouse[name](),
  touchscreen: (page, name) => page.touchscreen[name](),
};

for (const [target, names] of Object.entries(EXPECTED_ACTIONS)) {
  for (const name of names) {
    test(`${target}.${name} の後の step には、それより前の判定を数えない`, async () => {
      const page = fakePage();
      const { steps, capture } = recorder();
      await assert.rejects(playScenario(page, {
        capture,
        run: async ({ step, expect }) => {
          expect(true, "操作の前の判定");
          await ACT[target](page, name);
          await step("操作の後の画面", {});
        },
      }), /step「操作の後の画面」の前に/u);
      assert.equal(steps.length, 0);
    });
  }
}

test("撮る位置を合わせる scrollIntoViewIfNeeded は操作に数えず、その前の判定を残す", async () => {
  const page = fakePage();
  const { steps, capture } = recorder();
  await playScenario(page, {
    capture,
    run: async ({ step, expect }) => {
      expect(true, "確かめた");
      await page.locator("section").scrollIntoViewIfNeeded();
      await step("位置を合わせて撮った画面", {});
    },
  });
  assert.deepEqual(steps.map((step) => step.checks), [1]);
});

test("差し替えた操作と待ちも、元の this と引数で呼び、戻り値をそのまま返す", async () => {
  const page = fakePage("/settings");
  await playScenario(page, {
    capture: () => {},
    run: async ({ step }) => {
      assert.equal(await page.goto("/x", "load"), "goto /settings /x load");
      assert.equal(await page.locator("#save").click("left"), "click #save left");
      assert.equal(await page.keyboard.press("Enter"), "press keyboard Enter");
      assert.equal(await page.locator("h1").waitFor({ state: "attached" }), "waitFor h1 attached");
      assert.equal(await page.waitForURL("/done"), "waitForURL /settings /done");
      assert.equal(await page.locator("h2").waitForFunction("f"), "waitForFunction h2 f");
      await step("確かめた画面", {});
    },
  });
});

test("locator.waitFor・locator.waitForFunction・page.waitForURL・page.waitForFunction を成功したときだけ判定として数える", async () => {
  const page = fakePage();
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(page, {
    capture,
    run: async ({ step }) => {
      await page.locator("h1").waitFor();
      await page.locator("h1").waitForFunction("f");
      await page.waitForURL();
      await page.waitForFunction();
      await step("見出しと URL を確かめた画面", {});
      await page.waitForResponse();
      assert.equal(await page.locator("missing").waitFor({ state: "never" }).then(() => true, () => false), false);
      await step("待ちの失敗を握りつぶした画面", {});
    },
  }), /step「待ちの失敗を握りつぶした画面」の前に/u);
  assert.deepEqual(steps.map((step) => step.checks), [4]);
});

test("操作より前に始めた待ちは、操作の後に終わっても判定に数えない", async () => {
  const page = fakePage();
  let release;
  const until = new Promise((resolve) => {
    release = resolve;
  });
  await assert.rejects(playScenario(page, {
    capture: () => {},
    run: async ({ step }) => {
      const early = page.locator("h1").waitFor({ until });
      await page.locator("button").click();
      release();
      await early;
      await step("押す前の画面で満たされた待ちだけの画面", {});
    },
  }), /step「押す前の画面で満たされた待ちだけの画面」の前に/u);
});

test("別のページの Locator の操作と待ちは、このページの判定にも操作にも数えない", async () => {
  const page = fakePage();
  const other = fakePage("/terms");
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(page, {
    capture,
    run: async ({ step }) => {
      await page.locator("h1").waitFor();
      await other.locator("button").click();
      await step("別ページで押しても、このページの判定は残る", {});
      await page.goto("/next");
      await other.locator("h1").waitFor();
      await step("別ページを待っただけの画面", {});
    },
  }), /step「別ページを待っただけの画面」の前に/u);
  assert.deepEqual(steps.map((step) => step.checks), [1]);
});

test("シナリオが終わると、成功でも失敗でも数えるための差し替えを外し、元の持ち主の関数に戻す", async () => {
  const page = fakePage();
  const targets = { page, locator: FakeLocator.prototype, keyboard: page.keyboard, mouse: page.mouse, touchscreen: page.touchscreen };
  const snapshot = () => Object.entries(targets).map(([key, target]) => [key, Object.getOwnPropertyNames(target).sort(), [...(EXPECTED_ACTIONS[key] ?? []), ...(EXPECTED_CHECKS[key] ?? [])].map((name) => target[name])]);
  const before = snapshot();
  await playScenario(page, {
    capture: () => {},
    run: async () => {
      assert.notDeepEqual(snapshot(), before);
    },
  });
  assert.deepEqual(snapshot(), before);
  await assert.rejects(playScenario(page, {
    capture: () => {},
    run: async () => {
      throw new Error("シナリオの失敗");
    },
  }), /^Error: シナリオの失敗$/u);
  assert.deepEqual(snapshot(), before);
});

test("差し替える操作が page に無ければ、何も差し替えずに止める", async () => {
  const page = fakePage();
  page.touchscreen = {};
  await assert.rejects(playScenario(page, { capture: () => {}, run: async () => {} }), /tap が見つからない/u);
  assert.deepEqual(Object.getOwnPropertyNames(page).sort(), ["keyboard", "label", "mouse", "touchscreen"]);
  assert.equal(Object.getOwnPropertyNames(page.mouse).includes("click"), false);
});

test("expectNoProblems は判定として数え、問題があってもその場では止めず、シナリオの最後にまとめて失敗にする", async () => {
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(fakePage(), {
    capture,
    run: async ({ step, expectNoProblems }) => {
      expectNoProblems("見出しの折り返し", ["320px /login: 1文字だけの行"]);
      expectNoProblems("見出しの折り返し", []);
      await step("2幅を測った画面", {});
      expectNoProblems("セーフエリアへの重なり", ["iPhone: 上端 10px", "iPhone: 下端 5px"]);
      await step("端末の画面", {});
    },
  }), (error) => {
    assert.equal(error.message, "あとでまとめて確かめた判定のうち 3 件が成り立たなかった:\n見出しの折り返し: 320px /login: 1文字だけの行\nセーフエリアへの重なり: iPhone: 上端 10px\nセーフエリアへの重なり: iPhone: 下端 5px");
    return true;
  });
  assert.deepEqual(steps.map((step) => step.checks), [2, 1]);
  await playScenario(fakePage(), {
    capture: () => {},
    run: async ({ step, expectNoProblems }) => {
      expectNoProblems("問題なし", []);
      await step("問題のない画面", {});
    },
  });
});

test("途中で止まったシナリオも、元の失敗の stack と、それまでの expectNoProblems の失敗を一緒に出す", async () => {
  await assert.rejects(playScenario(fakePage(), {
    capture: () => {},
    run: async ({ step, expectNoProblems }) => {
      expectNoProblems("重なり", ["幅 320 で 1 件"]);
      await step("撮った画面", {});
      await step("判定のない画面", {});
    },
  }), (error) => {
    assert.match(error.message, /^Error: step「判定のない画面」の前に/u);
    assert.match(error.message, /\n {4}at /u);
    assert.match(error.message, /\n\nあとでまとめて確かめた判定のうち 1 件が成り立たなかった:\n重なり: 幅 320 で 1 件$/u);
    assert.match(error.cause.message, /^step「判定のない画面」の前に/u);
    return true;
  });
});

test("Error でない値で止まっても、その値と expectNoProblems の失敗を一緒に出す", async () => {
  await assert.rejects(playScenario(fakePage(), {
    capture: () => {},
    run: async ({ expectNoProblems }) => {
      expectNoProblems("重なり", ["1 件"]);
      throw "文字列の失敗";
    },
  }), (error) => {
    assert.match(error.message, /^文字列の失敗\n\nあとでまとめて/u);
    assert.equal(error.cause, "文字列の失敗");
    return true;
  });
});

for (const thrown of [null, undefined]) {
  test(`${thrown} で止まったシナリオも失敗にする`, async () => {
    await assert.rejects(playScenario(fakePage(), {
      capture: () => {},
      run: async () => {
        throw thrown;
      },
    }), (error) => error === thrown);
  });
}
