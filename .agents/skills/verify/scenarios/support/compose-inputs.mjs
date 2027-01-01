export const COMPOSE_FILLS = {
  mail: async (page) => {
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  },
  geki: async (page) => {
    await page.getByRole("combobox", { name: /^学年/u }).selectOption("年少（3歳児）");
    await page.getByRole("textbox", { name: /^子どもの人数/u }).fill("6");
    await page.getByRole("combobox", { name: /^台本の長さ/u }).selectOption("5分程度");
    await page.getByRole("textbox", { name: /^物語のテーマ/u }).fill("みんなで大きなかぶを抜く");
  },
  seisaku: async (page) => {
    await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
    await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
    await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
  },
  youroku: async (page) => {
    await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
    await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
    await page.getByRole("textbox", { name: /^前年度記録/u }).fill("去年は積み木を一人で積んで崩していた。");
  },
  kotoba: async (page) => {
    await page.getByRole("textbox", { name: /^言いたくなった言葉や困っている状況/u }).fill("早く靴をはいて！");
    await page.getByRole("textbox", { name: /^年齢/u }).fill("3歳");
  },
  otayori: async (page) => {
    await page.getByRole("combobox", { name: /^種類/u }).selectOption("行事・事務の案内");
    await page.getByRole("textbox", { name: /^伝えたいこと/u }).fill("秋の遠足でどんぐり拾いをする。雨の日は次の日に延ばす。");
    await page.locator("#otayori-date-time").fill("10月16日 9時集合");
    await page.locator("#otayori-place").fill("ひだまり公園");
    await page.locator("#otayori-belongings").fill("お弁当、水筒");
    await page.getByRole("combobox", { name: /^宛先/u }).selectOption("園全体");
    await page.getByRole("textbox", { name: /^月や季節/u }).fill("10月");
  },
  denwa: async (page) => {
    await page.getByRole("textbox", { name: /^電話の用件/u }).fill("園庭で転んで、ひざをすりむいたことの報告");
    await page.getByRole("textbox", { name: /^伝える事実/u }).fill("10時半ごろ、園庭で走っていて転んだ。右ひざをすりむいた。水で洗って、ばんそうこうを貼った。");
    await page.getByRole("combobox", { name: /^保護者の様子/u }).selectOption("心配している");
    await page.getByRole("textbox", { name: /^避けたいこと/u }).fill("「たいしたことはない」という言い方");
  },
  hiyari: async (page) => {
    await page.getByRole("textbox", { name: /^起きた日時/u }).fill("6月12日 10時20分ごろ");
    await page.getByRole("textbox", { name: /^起きた場所/u }).fill("園庭のブランコの前");
    await page.getByRole("textbox", { name: /^何が起きそうだったか/u }).fill("ブランコをこいでいる子どもの前を、ボールを追いかけた別の子どもが横切り、ぶつかりそうになった。");
    await page.getByRole("combobox", { name: /^けがの有無/u }).selectOption("けがなし");
    await page.getByRole("textbox", { name: /^子どもの年齢と人数/u }).fill("4歳児2人");
    await page.getByRole("textbox", { name: /^その場でしたこと/u }).fill("近くにいた職員が声をかけて止め、2人にけががないかを見た。");
  },
  asobi: async (page) => {
    await page.getByRole("textbox", { name: /^年齢/u }).fill("3歳児");
    await page.getByRole("textbox", { name: /^場所/u }).fill("保育室");
    await page.getByRole("textbox", { name: /^人数/u }).fill("20人");
    await page.getByRole("textbox", { name: /^使える道具/u }).fill("新聞紙、ビニールテープ");
    await page.getByRole("textbox", { name: /^ねらいや今の様子/u }).fill("雨で外に出られず、体を動かして発散したい");
  },
  hattatsu: async (page) => {
    await page.getByRole("textbox", { name: /^年齢/u }).fill("4歳児");
    await page.getByRole("textbox", { name: /^困っている場面/u }).fill("片づけの時間になると、床に寝ころんで泣き、20分くらい動けなくなる。");
    await page.getByRole("textbox", { name: /^ふだんの様子/u }).fill("積み木が好きで、一人でよく集中して遊んでいる。");
    await page.getByRole("textbox", { name: /^これまでに試したこと/u }).fill("何度も声をかけたが、もっと大きな声で泣いた。");
  },
  ehon: async (page) => {
    await page.getByRole("textbox", { name: /^どんな絵本を探しているか/u }).fill("雨の日が楽しみになる絵本");
    await page.getByRole("textbox", { name: /^年齢/u }).fill("3歳児");
    await page.getByRole("textbox", { name: /^使う場面/u }).fill("外に出られない日の朝の会");
  },
  nurie: async (page) => {
    await page.getByRole("textbox", { name: /^テーマ/u }).fill("ぞう");
    await page.getByRole("combobox", { name: /^対象年齢/u }).selectOption("1〜2歳");
  },
  illust: async (page) => {
    await page.getByRole("textbox", { name: /^内容/u }).fill("園庭の大きな木");
    await page.getByRole("textbox", { name: /^画風/u }).fill("やわらかい水彩");
  },
};
