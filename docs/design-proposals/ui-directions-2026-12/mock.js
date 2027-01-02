const params = new URLSearchParams(location.search);
const proposal = params.get("p") ?? "a";
const screen = params.get("s") ?? "home";

document.documentElement.dataset.proposal = proposal;
document.documentElement.dataset.screen = screen;
const sheet = document.createElement("link");
sheet.rel = "stylesheet";
sheet.href = `./${proposal}.css`;
document.head.append(sheet);

const ICON_PATHS = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  seisaku: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  nurie: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.6-1.2.2-2.6 1.6-2.6H17a4 4 0 0 0 4-4c0-5-4-9.6-9-9.6Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15" cy="8" r="1"/>',
  illust: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  ai: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  youroku: '<path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3Z"/><path d="M8 9h6M8 13h6"/>',
  geki: '<path d="M4 5c3 1.5 13 1.5 16 0v6c0 5-3.5 8-8 8s-8-3-8-8Z"/><path d="M9 10h.01M15 10h.01M9.5 14c1.5 1.2 3.5 1.2 5 0"/>',
  home: '<path d="m3 11 9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1Z"/>',
  runs: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  shared: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  members: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 9M22 21a7 7 0 0 0-4-6.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/>',
  inbox: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v6H3v-6Z"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9Z"/>',
};

const icon = (name) =>
  `<svg class="i i--${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;

const APPS = [
  { id: "mail", name: "メール返信", desc: "保護者向けメールの下書きを整えます", status: "ready" },
  { id: "seisaku", name: "製作レシピ", desc: "年齢や素材に合わせた製作案を考えます", status: "ready" },
  { id: "nurie", name: "ぬりえ", desc: "年齢に合った線画のぬりえを作ります", status: "input" },
  { id: "illust", name: "イラスト", desc: "保育で使えるオリジナル画像を作ります", status: "input" },
  { id: "youroku", name: "指導要録", desc: "記録をもとに文案と校正結果を作ります", status: "ready" },
  { id: "geki", name: "劇脚本メーカー", desc: "人数と学年に合わせた劇の台本を作ります", status: "soon" },
  { id: "ai", name: "minori AI", desc: "日々の相談や調べものを支えます", status: "soon" },
];
const STATUS_LABEL = { ready: "生成できます", input: "入力のみ", soon: "準備中" };

const RUNS = [
  { app: "mail", title: "遠足の持ち物についての返信", time: "12/15 09:42", status: "done" },
  { app: "seisaku", title: "4歳児・紙皿でつくるクリスマスリース", time: "12/14 17:10", status: "done" },
  { app: "youroku", title: "ゆり組 3学期の文案", time: "12/14 15:03", status: "running" },
  { app: "mail", title: "発熱でのお迎え依頼への返信", time: "12/13 11:28", status: "done" },
  { app: "nurie", title: "雪だるまとうさぎ（3-4歳）", time: "12/12 16:55", status: "failed" },
  { app: "seisaku", title: "2歳児・新聞紙あそび", time: "12/11 10:15", status: "done" },
];
const RUN_LABEL = { done: "完了", running: "生成中", failed: "失敗" };
const appName = (id) => APPS.find((a) => a.id === id).name;

const NAV = [
  { id: "home", label: "ホーム", icon: "home" },
  { id: "runs", label: "AI結果", icon: "runs" },
  { id: "shared", label: "園の共有", icon: "shared" },
  { id: "members", label: "園の管理", icon: "members" },
  { id: "settings", label: "設定", icon: "settings" },
];

function shell(active, content) {
  return `
  <div class="shell">
    <header class="topbar">
      <a class="wordmark" href="#">minori</a>
      <button class="garden-switch" type="button"><span class="garden-switch__label">表示中の園</span><span class="garden-switch__name">ひまわり保育園</span>${icon("chevron")}</button>
      <span class="avatar" aria-label="さくら先生">さ</span>
    </header>
    <nav class="nav" aria-label="メイン">
      <div class="nav__brand">minori</div>
      ${NAV.map((n) => `<a class="nav__item${n.id === active ? " is-active" : ""}" href="#">${icon(n.icon)}<span>${n.label}</span></a>`).join("")}
      <div class="nav__apps">
        <p class="nav__caption">AI App</p>
        ${APPS.filter((a) => a.status !== "soon").map((a) => `<a class="nav__app" href="#">${icon(a.id)}<span>${a.name}</span></a>`).join("")}
      </div>
    </nav>
    <main class="main">${content}</main>
  </div>`;
}

function appCard(app, index) {
  const action = app.status === "soon"
    ? `<span class="btn btn--disabled">準備中</span>`
    : `<a class="btn btn--primary" href="#">入力画面を開く</a>`;
  return `
  <article class="app app--${app.id}" data-status="${app.status}">
    <span class="app__num">${String(index + 1).padStart(2, "0")}</span>
    <span class="app__icon">${icon(app.id)}</span>
    <div class="app__body">
      <h3 class="app__name">${app.name}</h3>
      <p class="app__desc">${app.desc}</p>
    </div>
    <span class="chip chip--${app.status}">${STATUS_LABEL[app.status]}</span>
    <div class="app__action">${action}</div>
  </article>`;
}

function runRow(run) {
  return `
  <li class="run">
    <span class="run__icon app--${run.app}">${icon(run.app)}</span>
    <div class="run__body">
      <p class="run__title">${run.title}</p>
      <p class="run__meta"><span>${appName(run.app)}</span><span>${run.time}</span></p>
    </div>
    <span class="chip chip--run-${run.status}">${RUN_LABEL[run.status]}</span>
  </li>`;
}

const SCREENS = {
  login: () => `
  <div class="entry">
    <section class="entry__visual" aria-hidden="true">
      <div class="entry__art">
        <span class="blob blob--1"></span><span class="blob blob--2"></span><span class="blob blob--3"></span>
      </div>
      <p class="entry__quote">保育のことばとアイデアを、<br>ひとつずつ育てる。</p>
    </section>
    <section class="entry__panel">
      <p class="wordmark wordmark--lg">minori</p>
      <h1 class="entry__title">ログイン</h1>
      <p class="entry__lead">園のアカウントでログインしてください。</p>
      <form class="form">
        <label class="field"><span class="field__label">メールアドレス</span><input class="input" value="sakura@example.jp"></label>
        <label class="field"><span class="field__label">パスワード</span><input class="input" type="password" value="password123"></label>
        <button class="btn btn--primary btn--block" type="button">ログイン</button>
      </form>
      <p class="entry__alt">はじめての方は <a href="#">アカウントをつくる</a></p>
      <p class="entry__legal"><a href="#">利用規約</a><a href="#">プライバシーポリシー</a></p>
    </section>
  </div>`,

  home: () => shell("home", `
    <section class="hero">
      <p class="eyebrow">12月15日（月）</p>
      <h1 class="hero__title">おかえりなさい、<br class="sp">さくら先生</h1>
      <p class="hero__lead">今日はどのサポートを使いますか。</p>
    </section>
    <div class="home-grid">
      <section class="apps-section">
        <div class="section-head"><h2>AI App</h2><span class="count">7 Apps</span></div>
        <div class="apps">${APPS.map(appCard).join("")}</div>
      </section>
      <aside class="recent">
        <div class="section-head"><h2>最近のAI結果</h2><a href="#" class="link">すべて見る</a></div>
        <ul class="runs runs--compact">${RUNS.slice(0, 3).map(runRow).join("")}</ul>
        <div class="prep">
          <h3>画像の準備</h3>
          <p>minori AI で使う画像を、表示中の園へアップロードできます。</p>
          <a class="btn btn--secondary" href="#">画像を準備する</a>
        </div>
      </aside>
    </div>`),

  compose: () => shell("home", `
    <a class="back" href="#">${icon("back")}ホーム</a>
    <section class="compose-head">
      <span class="app__icon app--mail">${icon("mail")}</span>
      <div><h1 class="page-title">メール返信</h1><p class="page-lead">保護者からのメールに合わせて、返信の下書きを作ります。</p></div>
    </section>
    <div class="compose">
      <form class="card form">
        <label class="field"><span class="field__label">保護者からのメール</span>
          <textarea class="input input--area">いつもお世話になっております。明日の遠足ですが、水筒は凍らせたお茶でも大丈夫でしょうか。また、雨天の場合は通常保育になりますか。</textarea></label>
        <p class="hint">${icon("shield")}氏名らしき語が2か所あります。送る前に伏せ字にできます。</p>
        <label class="field"><span class="field__label">伝えたいこと</span><input class="input" value="凍らせたお茶は可。雨天時は通常保育。"></label>
        <div class="field"><span class="field__label">文体</span>
          <div class="segmented"><button class="is-on" type="button">ていねい</button><button type="button">やわらかく</button><button type="button">簡潔に</button></div></div>
        <button class="btn btn--primary btn--block" type="button">下書きを作る</button>
      </form>
      <section class="card result" aria-label="生成結果">
        <div class="result__head"><h2>下書き</h2><span class="chip chip--run-done">完了</span></div>
        <div class="result__text">
          <p>いつも温かいお言葉をありがとうございます。</p>
          <p>明日の遠足の水筒は、凍らせたお茶でも大丈夫です。溶けた水でリュックがぬれないよう、タオルで包んでいただけると安心です。</p>
          <p>雨天の場合は遠足を延期し、通常保育となります。当日の朝7時までに連絡帳アプリでお知らせします。</p>
        </div>
        <div class="result__actions"><button class="btn btn--secondary" type="button">${icon("copy")}コピー</button><button class="btn btn--ghost" type="button">編集して保存</button></div>
      </section>
    </div>`),

  runs: () => shell("runs", `
    <section class="page-head"><h1 class="page-title">AI結果</h1><p class="page-lead">ひまわり保育園で作った結果を、新しい順に表示しています。</p></section>
    <div class="toolbar">
      <label class="search">${icon("search")}<input class="input" placeholder="タイトルで探す"></label>
      <div class="filters"><button class="filter is-on" type="button">すべて</button>${["mail", "seisaku", "youroku", "nurie"].map((id) => `<button class="filter" type="button">${appName(id)}</button>`).join("")}</div>
    </div>
    <ul class="runs card">${RUNS.map(runRow).join("")}</ul>
    <div class="pager"><button class="btn btn--ghost" type="button">さらに読み込む</button></div>`),

  settings: () => shell("settings", `
    <section class="page-head"><h1 class="page-title">設定</h1></section>
    <div class="settings">
      <section class="card group"><h2 class="group__title">アカウント</h2>
        <dl class="rows"><div class="row"><dt>名前</dt><dd>さくら先生</dd></div><div class="row"><dt>メールアドレス</dt><dd>sakura@example.jp</dd></div><div class="row"><dt>役割</dt><dd>園長・主任</dd></div></dl></section>
      <section class="card group"><h2 class="group__title">セキュリティ</h2>
        <div class="row row--action"><div><p class="row__label">2段階認証</p><p class="row__note">ログイン時に確認コードを求めます</p></div><span class="toggle is-on" role="switch" aria-checked="true"></span></div>
        <div class="row row--action"><div><p class="row__label">ログイン中の端末</p><p class="row__note">2台</p></div><a class="link" href="#">確認する</a></div></section>
      <section class="card group"><h2 class="group__title">園とデータ</h2>
        <div class="row row--action"><div><p class="row__label">AI結果の保存期間</p><p class="row__note">90日後に自動で削除します</p></div><a class="link" href="#">変更</a></div>
        <div class="row row--action"><div><p class="row__label">データの書き出し</p><p class="row__note">CSVで受け取れます</p></div><a class="btn btn--secondary" href="#">書き出す</a></div></section>
      <section class="card group group--quiet">
        <div class="row row--action"><a class="link" href="#">利用規約とプライバシーポリシー</a></div>
        <div class="row row--action"><button class="btn btn--danger" type="button">ログアウト</button></div></section>
    </div>`),

  states: () => shell("runs", `
    <section class="page-head"><h1 class="page-title">状態の見え方</h1><p class="page-lead">空・読み込み中・エラーを同じ部品で表します。</p></section>
    <div class="states">
      <section class="card state state--empty">
        <span class="state__icon">${icon("inbox")}</span>
        <h2>AI結果はまだありません</h2>
        <p>作った下書きや案はここに並びます。</p>
        <a class="btn btn--primary" href="#">メール返信を試す</a>
      </section>
      <section class="card state state--loading" aria-busy="true">
        <p class="state__label">読み込んでいます</p>
        ${Array.from({ length: 3 }, () => `<div class="skeleton"><span class="sk sk--icon"></span><span class="sk sk--line"></span><span class="sk sk--line sk--short"></span></div>`).join("")}
      </section>
      <section class="card state state--error" role="alert">
        <span class="state__icon">${icon("alert")}</span>
        <h2>AI結果を読み込めませんでした</h2>
        <p>通信が不安定なようです。入力した内容は残っています。</p>
        <button class="btn btn--secondary" type="button">もう一度読み込む</button>
      </section>
    </div>`),
};

document.body.innerHTML = (SCREENS[screen] ?? SCREENS.home)();
