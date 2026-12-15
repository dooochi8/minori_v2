import assert from "node:assert/strict";
import test from "node:test";

import { COUNTED_ACTIONS, COUNTED_CHECKS, playScenario } from "../scripts/drive-checks.mjs";

function fakeMethods(names, behaviour) {
  return Object.fromEntries(names.map((name) => [name, behaviour(name)]));
}

class FakeLocator {
  constructor(selector) {
    this.selector = selector;
  }
}
for (const name of COUNTED_ACTIONS.locator) {
  FakeLocator.prototype[name] = async function locatorAction() {
    return `${name} ${this.selector}`;
  };
}
FakeLocator.prototype.waitFor = async function waitFor({ state = "visible" } = {}) {
  if (state === "never") throw new Error(`timeout ${this.selector}`);
  return `waited ${this.selector}`;
};

function fakePage() {
  const page = {
    url: "/",
    locator: (selector) => new FakeLocator(selector),
    async waitForResponse() {
      return "response";
    },
    keyboard: fakeMethods(COUNTED_ACTIONS.keyboard, (name) => async () => name),
    mouse: fakeMethods(COUNTED_ACTIONS.mouse, (name) => async () => name),
  };
  for (const name of COUNTED_ACTIONS.page) {
    page[name] = async function pageAction() {
      return `${name} ${this.url}`;
    };
  }
  for (const name of COUNTED_CHECKS.page) {
    page[name] = async function pageCheck() {
      return `${name} ${this.url}`;
    };
  }
  return page;
}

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

for (const [target, names] of Object.entries(COUNTED_ACTIONS)) {
  for (const name of names) {
    test(`${target}.${name} の後の step には、それより前の判定を数えない`, async () => {
      const page = fakePage();
      const { steps, capture } = recorder();
      const act = { page: () => page[name](), locator: () => page.locator("button")[name](), keyboard: () => page.keyboard[name](), mouse: () => page.mouse[name]() }[target];
      await assert.rejects(playScenario(page, {
        capture,
        run: async ({ step, expect }) => {
          expect(true, "操作の前の判定");
          await act();
          await step("操作の後の画面", {});
        },
      }), /step「操作の後の画面」の前に/u);
      assert.equal(steps.length, 0);
    });
  }
}

test("差し替えた操作と待ちも、元の this と引数で呼び、戻り値をそのまま返す", async () => {
  const page = fakePage();
  page.url = "/settings";
  await playScenario(page, {
    capture: () => {},
    run: async ({ step }) => {
      assert.equal(await page.goto("/x"), "goto /settings");
      assert.equal(await page.locator("#save").click(), "click #save");
      assert.equal(await page.locator("h1").waitFor(), "waited h1");
      assert.equal(await page.waitForURL(), "waitForURL /settings");
      assert.equal(await page.keyboard.press("Enter"), "press");
      assert.equal(await page.locator("h2").waitFor(), "waited h2");
      await step("確かめた画面", {});
    },
  });
});

test("locator.waitFor・page.waitForURL・page.waitForFunction を成功したときだけ判定として数える", async () => {
  const page = fakePage();
  const { steps, capture } = recorder();
  await assert.rejects(playScenario(page, {
    capture,
    run: async ({ step }) => {
      await page.locator("h1").waitFor();
      await page.waitForURL();
      await page.waitForFunction();
      await step("見出しと URL を確かめた画面", {});
      await page.waitForResponse();
      assert.equal(await page.locator("missing").waitFor({ state: "never" }).then(() => true, () => false), false);
      await step("待ちの失敗を握りつぶした画面", {});
    },
  }), /step「待ちの失敗を握りつぶした画面」の前に/u);
  assert.deepEqual(steps.map((step) => step.checks), [3]);
});

test("シナリオが終わると、成功でも失敗でも数えるための差し替えを元に戻す", async () => {
  const page = fakePage();
  const snapshot = () => ({
    page: [...COUNTED_ACTIONS.page, ...COUNTED_CHECKS.page].map((name) => page[name]),
    locator: [...COUNTED_ACTIONS.locator, ...COUNTED_CHECKS.locator].map((name) => FakeLocator.prototype[name]),
    keyboard: COUNTED_ACTIONS.keyboard.map((name) => page.keyboard[name]),
    mouse: COUNTED_ACTIONS.mouse.map((name) => page.mouse[name]),
  });
  const before = snapshot();
  await playScenario(page, {
    capture: () => {},
    run: async () => {
      assert.notEqual(FakeLocator.prototype.waitFor, before.locator.at(-1));
      assert.notEqual(page.keyboard.press, before.keyboard[2]);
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
  delete page.mouse.wheel;
  const goto = page.goto;
  await assert.rejects(playScenario(page, { capture: () => {}, run: async () => {} }), /wheel が見つからない/u);
  assert.equal(page.goto, goto);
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
