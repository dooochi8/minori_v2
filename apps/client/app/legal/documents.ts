import { DEFAULT_COST_LINES, MANAGER_ROLES_LABEL, ROLE_LABELS, SHARE_VISIBILITY_LABELS, SUPPORT_GRANT_REASON_RETENTION_DAYS, type ConsentDocumentKind } from "@minori/contracts";

import { CONTACT_ADDRESS } from "../support/contact";
import { COST_LINE_RANGE_LABEL } from "../usage/cost-lines-copy";

export type LegalInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "mail"; readonly label: string; readonly address: string }
  | { readonly kind: "line-break" };

export type LegalBlock =
  | { readonly kind: "paragraph"; readonly content: readonly LegalInline[] }
  | { readonly kind: "ordered-list"; readonly items: readonly (readonly LegalInline[])[] }
  | { readonly kind: "bullet-list"; readonly items: readonly (readonly LegalInline[])[] }
  | { readonly kind: "table"; readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] };

export interface LegalSection {
  readonly heading: string;
  readonly blocks: readonly LegalBlock[];
}

export interface LegalDocumentBody {
  readonly effectiveDate: string;
  readonly lead: readonly LegalBlock[];
  readonly sections: readonly LegalSection[];
}

const OPERATOR = "平野紀仁";
const OWNER = ROLE_LABELS.owner;
const ADMIN = ROLE_LABELS.admin;
const DEFAULT_STOP_LABEL = `${DEFAULT_COST_LINES.stop_jpy.toLocaleString("ja-JP")}円`;
const SUPPORT_VIEW_CONSENT_RULE = `本人の入力と生成物は本人の許可、園で共有したものと園の設定は、${OWNER}または${ADMIN}の許可によります。`;
const EFFECTIVE_DATE = "【外部ベータの開始日に記入】";

type InlineSource = string | LegalInline;

function inline(source: InlineSource): LegalInline {
  return typeof source === "string" ? { kind: "text", text: source } : source;
}

function paragraph(...content: readonly InlineSource[]): LegalBlock {
  return { kind: "paragraph", content: content.map(inline) };
}

type ItemSource = string | readonly InlineSource[];

function items(sources: readonly ItemSource[]): readonly (readonly LegalInline[])[] {
  return sources.map((source) => (typeof source === "string" ? [inline(source)] : source.map(inline)));
}

function orderedList(...sources: readonly ItemSource[]): LegalBlock {
  return { kind: "ordered-list", items: items(sources) };
}

function bulletList(...sources: readonly ItemSource[]): LegalBlock {
  return { kind: "bullet-list", items: items(sources) };
}

function table(columns: readonly string[], rows: readonly (readonly string[])[]): LegalBlock {
  return { kind: "table", columns, rows };
}

function section(heading: string, ...blocks: readonly LegalBlock[]): LegalSection {
  return { heading, blocks };
}

const LINE_BREAK: LegalInline = { kind: "line-break" };
const CONTACT_MAIL: LegalInline = { kind: "mail", label: CONTACT_ADDRESS, address: CONTACT_ADDRESS };
const CONTACT = paragraph(OPERATOR, LINE_BREAK, CONTACT_MAIL);

const TERMS: LegalDocumentBody = {
  effectiveDate: EFFECTIVE_DATE,
  lead: [],
  sections: [
    section(
      "第1条（この規約について）",
      orderedList(
        `この利用規約（以下「本規約」）は、${OPERATOR}（以下「運営者」）が提供する「minori」（以下「本サービス」）の利用条件を定めます。`,
        "利用者は、本規約とプライバシーポリシーに同意したうえで本サービスを利用します。",
      ),
    ),
    section(
      "第2条（本サービスの内容）",
      orderedList(
        "本サービスは、保育園・幼稚園等で働く職員の文章づくりや教材準備を、AI を使って支援するサービスです。現在は、メール返信の下書き、製作レシピ、ぬりえ、イラスト、指導要録の文案、劇の脚本の作成を提供します。",
        "本サービスは、作った文章を相手へ送ったり、行政へ提出したり、外部のシステムへ登録したりはしません。",
        "本サービスは現在ベータ版として提供しています。機能や画面は予告なく変わることがあります。",
      ),
    ),
    section(
      "第3条（利用できる人と登録）",
      orderedList(
        "本サービスを利用できるのは、日本国内に住む18歳以上の方で、保育園・幼稚園等に勤める方またはこれに準じる方です。",
        "登録には、メールアドレス、パスワード、メールアドレスの確認が必要です。",
        "本サービスは園単位で使います。園の管理者からの招待を受けて参加するか、運営者の承認を受けて園を新しく作ります。",
        "運営者は、登録の内容に偽りがある場合など、相当の理由があるときは、登録や園の作成をお断りすることがあります。",
      ),
    ),
    section(
      "第4条（アカウントの管理）",
      orderedList(
        "利用者は、自分のパスワード等を自分の責任で管理し、他人に使わせてはいけません。",
        `2段階認証を設定できます。【要記入：将来、${OWNER}・${ADMIN}に必須にする場合はその旨】`,
      ),
    ),
    section(
      "第5条（園と役割）",
      orderedList(
        `園には${OWNER}、${ADMIN}、${ROLE_LABELS.member}の役割があります。${OWNER}は園の削除、保持期間の変更、${OWNER}の追加などを、${MANAGER_ROLES_LABEL}はメンバーの招待などを行えます。`,
        `${OWNER}や${ADMIN}であっても、ほかの職員が共有していない入力や生成結果を見ることはできません。`,
        "園を退いた場合、その園で作った個人のデータは見られなくなります。園で共有したものは園に残ります（第9条）。",
      ),
    ),
    section(
      "第6条（入力する内容）",
      orderedList(
        "利用者は、入力する内容について、必要な権利を持ち、法令に従って入力するものとします。",
        "子どもや保護者などの実名・住所・連絡先は、できるだけ入力しないでください。本サービスは、それらしい入力に注意を表示しますが、すべてを見つけたり、自動で匿名にしたりはできません。",
        "子どもや保護者などの情報を入力する場合は、勤務先の園の決まりや、必要な同意に従ってください。",
      ),
    ),
    section(
      "第7条（AI が作るものについて）",
      orderedList(
        "AI が作る文章や画像（以下「生成物」）は下書きです。利用者は、使う前に内容を確かめてください。",
        "生成物には、誤り、事実と違う内容、入力にない内容が含まれることがあります。指導要録などの記録は、人が確かめるまで完成したものとして扱わないでください。",
        "本サービスは、医療上の診断、法的な判断、緊急時の対応に代わるものではありません。",
        "イラストやぬりえは、特定の作家やキャラクターに似せることを保証しません。他人の権利を侵す使い方をしないでください。",
      ),
    ),
    section(
      "第8条（生成物と入力の権利）",
      orderedList(
        "利用者が入力した内容の権利は、利用者または正当な権利者に残ります。",
        "生成物は、利用者が自由に利用できます。運営者は、生成物について利用者に権利を主張しません。",
        "運営者は、本サービスの提供・維持・不具合の対応に必要な範囲でのみ、入力と生成物を取り扱います。利用者の同意なく、それ以外の目的（たとえば品質改善のための本文の利用）には使いません。",
      ),
    ),
    section(
      "第9条（共有）",
      orderedList(
        `利用者は、生成物を、その時点の内容で園の中に共有できます。見える範囲は「${SHARE_VISIBILITY_LABELS.organization}」または「${SHARE_VISIBILITY_LABELS.administrators}」から選びます。`,
        "共有を見た人は、内容の閲覧とコピーができ、画像はダウンロードできます。端末に保存されたものを運営者が取り消すことはできません。",
        `共有したものは、共有した日から園の保持期間のあいだ残ります。共有した人が園を退いても園に残り、「退園済み」と表示されます。その後の管理は${MANAGER_ROLES_LABEL}が行います。`,
        "共有を解除すると、すぐに見られなくなり、30日後に削除されます。",
        "共有した人がアカウントを削除した場合、その人が共有したものも削除されます（第15条）。",
      ),
    ),
    section(
      "第10条（利用枠と料金）",
      orderedList(
        "本サービスの利用料は、現在無料です。AI の利用には、園が契約した AI 事業者の料金がかかり、その事業者から園に請求されます（第11条）。運営者は、AI の料金を園や利用者から受け取りません。",
        "AI の利用には、園・利用者・機能ごとの利用枠があり、無制限の利用は保証しません。使い切った枠では、文章も画像も新しく作れなくなります。",
        `園の今月の AI の利用額（見積もり）が止める額に達するか、次の1回で超えるときは、画像の作成と、ウェブを検索する文章の作成を止めます。止める額は、はじめは${DEFAULT_STOP_LABEL}で、${OWNER}が${COST_LINE_RANGE_LABEL}の範囲で変えられます。この額を理由に、検索しない文章の作成は止めません。見積もりは実際の請求額と違うことがあり、請求額がこの額に収まることは保証しません。`,
        "本サービスを有料にする場合は、事前に料金と条件をお知らせします。",
      ),
    ),
    section(
      "第11条（園が契約する AI 事業者と API キー）",
      orderedList(
        `AI の機能は、園が自分で AI 事業者（文章は Anthropic、画像は Google）と契約し、${OWNER}がその API キーを登録すると使えます。登録していない園や、事業者がキーを受け付けなくなった園では、その事業者を使う AI の機能を使えません。`,
        "AI 事業者との契約は、園とその事業者の間のものです。園は、その事業者の規約を守り、料金を支払います。",
        "園は、料金の請求先を設定した有料のキーを登録します。請求先のない Google のキーでは、入力が Google の製品の改善に使われ、人が読むことがあるためです。",
        `キーの登録・差し替え・削除ができるのは${OWNER}だけです。`,
        "キーを削除すると、その事業者を使う新しい作成はすぐにできなくなり、削除は取り消せません。まだ事業者に送っていない作成は失敗になります。送った後の作成は最後まで進み、料金がかかることがあります。事業者の側のキーは残るので、使わないときは園が事業者の画面で無効にしてください。",
        "キーを登録した人が園を離れても、キーは園に残り、使われ続けます。個人で契約したキーは、離れる前に差し替えるか削除してください。",
        "運営者は、キーを暗号化して保管し、AI の機能の提供と、キーが使えるかの確認のためだけに使います。",
        "園には、本サービス専用のキーを作り、事業者の画面で支出の上限を決めておくことをおすすめします。キーが漏れた疑いがあるときは、すぐに事業者の画面で無効にしてください。運営者がキーの漏えいを知ったときは、すみやかに園にお知らせします。",
      ),
    ),
    section(
      "第12条（禁止事項）",
      paragraph("利用者は、次のことをしてはいけません。"),
      orderedList(
        "法令や公序良俗に反すること",
        "他人の権利（著作権、肖像権、プライバシーなど）を侵すこと",
        "他人の情報を、本人や勤務先の決まりに反して入力すること",
        "他人になりすますこと、ほかの利用者のアカウントを使うこと",
        "本サービスや他の利用者に過度な負荷をかけること、不正にアクセスすること、安全のための仕組みを回避しようとすること",
        "生成物を、人を傷つけたり欺いたりする目的に使うこと",
        "その他、運営者が相当の理由をもって不適切と判断すること",
      ),
    ),
    section(
      "第13条（利用の停止）",
      paragraph("運営者は、利用者が本規約に違反した場合など相当の理由があるときは、事前の通知なく、アカウントや園の利用を止めることがあります。"),
    ),
    section(
      "第14条（サービスの変更・中断・終了）",
      orderedList(
        "運営者は、保守、障害、外部の AI 事業者の障害などのため、本サービスの全部または一部を止めることがあります。",
        "運営者は、本サービスを終了する場合、相当の期間をおいてお知らせし、可能な範囲でデータの書き出しの機会を設けます。預かった API キーは、終了のときに削除します。",
      ),
    ),
    section(
      "第15条（同意の撤回、退園、退会）",
      orderedList(
        "利用者は、設定画面から本規約とプライバシーポリシーへの同意を撤回できます。撤回するとログアウトし、再び同意するまで本サービスを使えません。アカウントとデータは残ります。",
        `利用者は、自分の履歴を書き出せます。${OWNER}は、園の管理データと共有物を書き出せます。`,
        `利用者は、アカウントを削除できます。園の最後の${OWNER}は、先に別の人を${OWNER}にするか、園を削除してからでないとアカウントを削除できません。`,
        "削除したデータは、すぐに見られなくなり、30日間は取り消せます。その後、削除されます。API キーは除きます（第11条）。",
      ),
    ),
    section(
      "第16条（運営者の責任）",
      orderedList(
        "運営者は、本サービスと生成物に誤りや不具合がないことを保証しません。",
        "運営者は、本サービスに関して利用者に生じた損害について、運営者に故意または重大な過失がある場合を除き、1万円を上限として責任を負います。",
      ),
    ),
    section(
      "第17条（規約の変更）",
      orderedList(
        "運営者は、法令の範囲で本規約を変更できます。",
        "変更するときは、変更の内容と施行日を、施行日の前に本サービス上でお知らせします。",
        "大事な変更の場合は、改めて同意をお願いし、同意するまで本サービスを使えないことがあります。",
      ),
    ),
    section(
      "第18条（準拠法・管轄）",
      paragraph("本規約は日本法に従います。本サービスに関する紛争は、運営者の住所地を管轄する地方裁判所を第一審の専属的合意管轄裁判所とします。"),
    ),
    section("第19条（お問い合わせ）", CONTACT),
  ],
};

const PRIVACY: LegalDocumentBody = {
  effectiveDate: EFFECTIVE_DATE,
  lead: [
    paragraph(`${OPERATOR}（以下「運営者」）は、「minori」（以下「本サービス」）で扱う個人情報を、個人情報の保護に関する法律などの法令に従って、次のとおり扱います。`),
  ],
  sections: [
    section(
      "1. 運営者",
      bulletList(
        `名称：${OPERATOR}`,
        "住所：ご請求があれば、遅滞なくお知らせします",
        `代表者：${OPERATOR}`,
        ["連絡先：", CONTACT_MAIL],
      ),
    ),
    section(
      "2. 取り扱う情報",
      orderedList(
        "アカウントの情報：メールアドレス、パスワード（変換して保存し、元の文字は保存しません）、表示名、2段階認証の設定",
        "園と所属の情報：所属する園、役割、招待の宛先と状態、園を作るときの申請内容（園名、都道府県、申請者の役職、連絡先メール）",
        "入力と生成物：AI に入力した文章（メールの原文、指導要録のエピソードなど）、作られた文章と画像、編集した下書きと保存した版、共有したもの",
        "園の AI の API キー：暗号化したキー、登録した人と日時、Google のキーが有料だと園が申告した日時、キーが使えるかどうかの状態と確認の日時、最後の失敗の種類と日時",
        "園が決めた AI の月の額：知らせる額、止める額",
        "同意の記録：同意した文書の種類、版、日時、撤回した日時。文書の本文や IP アドレスは記録しません",
        "利用の記録：機能ごとの利用量と費用、操作の記録（本文は含みません）、エラーの種類",
        "端末に保存する情報：ログイン状態を保つための Cookie、通信が切れたときの未送信の入力（最長7日。ログアウトなどで消去）",
      ),
    ),
    section(
      "3. 利用目的",
      orderedList(
        "本サービスの提供（登録、ログイン、園の管理、AI による文章・画像の作成、履歴、共有、書き出し）",
        "本人確認、不正利用の防止、安全の確保",
        "利用枠と費用の管理",
        "不具合の調査と対応、お問い合わせへの対応",
        "本規約や本ポリシーの変更など、大事なお知らせの送付",
      ),
      paragraph("運営者は、入力や生成物の本文を、利用者の同意なく、上記以外の目的（たとえば品質改善）に使いません。"),
    ),
    section(
      "4. 外部の事業者に送る情報",
      paragraph("本サービスは、次の事業者のサービスを使っています。必要な部分だけを送ります。"),
      table(["事業者", "送る情報", "目的"], [
        ["Google LLC（Gemini API）", "AI への入力と、作成の指示、園の API キー", "画像の作成、キーの確認"],
        ["Cloudflare, Inc.", "本サービスで扱う情報全般", "サーバー、データベース、画像の保存"],
        ["Anthropic, PBC（Claude API）", "AI への入力と、作成の指示、園の API キー", "文章の作成、キーの確認"],
        ["Resend【要確認：正式な事業者名】", "メールアドレス、確認・招待メールの内容", "メールの送信"],
      ]),
      bulletList(
        "AI 事業者（Google と Anthropic）と契約するのは園です。運営者は、園が登録した API キーを使って、入力を園が契約した事業者に送ります。",
        "ウェブを検索する機能では、検索の言葉が、Anthropic の利用する検索の事業者にも渡ります。【要確認：事業者名】",
        "AI 事業者が入力を保持する期間や学習に使うかは、園とその事業者の契約と設定によります。運営者は、料金の請求先を設定した有料のキーを登録するよう園に求めますが、園の契約の条件までは確かめられません。【要確認：各事業者の保持期間】",
        "園の契約者は、AI 事業者の画面で利用量や料金を見られます。Google へは、契約者が見る利用の記録に、入力と生成物を保存しない指定を付けて送ります。この指定は、Google が不正利用の確認などのために保持することまで止めるとは限りません。【要確認：Google と Anthropic の画面で、入力と生成物が園の契約者に見えないこと】",
      ),
    ),
    section(
      "5. 第三者への提供",
      paragraph("運営者は、次の場合を除き、本人の同意なく個人情報を第三者に提供しません。"),
      orderedList(
        "法令に基づく場合",
        "人の生命、身体または財産の保護のために必要で、本人の同意を得ることが難しい場合",
        "その他、法令で認められる場合",
      ),
    ),
    section(
      "6. 園の中で見える範囲",
      orderedList(
        `共有していない入力と生成物は、本人だけが見られます。園の${OWNER}・${ADMIN}や運営者には見せません。`,
        `共有したものは、共有するときに選んだ範囲（${SHARE_VISIBILITY_LABELS.organization}、または${SHARE_VISIBILITY_LABELS.administrators}のみ）の人が見られます。`,
        `園の AI の API キーを登録した人の名前・日時・状態と、園の月の利用額は、${OWNER}・${ADMIN}が見られます。${ROLE_LABELS.member}には、機能が使えるかどうかと、使えない理由（キーの設定、止める額）を見せます。金額と、登録した人は見せません。登録したキーそのものは、${OWNER}にも見せません。`,
        `運営者が不具合対応のために本文を見る必要がある場合は、許可を得てから、期限を決めて見ます。${SUPPORT_VIEW_CONSENT_RULE}`,
      ),
    ),
    section(
      "7. 保存する期間",
      table(["情報", "期間"], [
        ["入力、作られた文章と画像", `作った日から365日（園の${OWNER}が30／90／180／365／730日から選べます）`],
        ["編集した版", "直近の20版まで（元の下書きの期間内）"],
        ["共有したもの", "共有した日から園の保持期間。解除したら30日後に削除"],
        ["園の AI の API キー", "差し替えるか削除するまで。暗号化したものは、その後もデータベースの履歴に最長7日残ります。園の削除を依頼したときは、その時点で削除【要確認：園の削除はまだ実装されていない】"],
        ["端末に残る未送信の入力", "最長7日"],
        ["サポートに見せる許可を出すときに書いた「相談の内容」", `許可が終わって（期限が来るか、取り消して）${SUPPORT_GRANT_REASON_RETENTION_DAYS}日後に削除`],
        ["サポートに見せる許可の記録（だれが、いつ、何を見せたか。相談の内容を除く）", "退会か園の削除まで。操作の記録に残る分は、次の行の730日"],
        ["利用と操作の記録（本文なし）", "730日"],
      ]),
      bulletList(
        "園が期間を短くした場合は、今あるデータにも適用します（7日前からお知らせします）。",
        "利用者が削除したデータは、すぐに見られなくなり、30日間は取り消せます。その後、削除します。API キーはすぐに削除し、取り消せません。",
        "バックアップには、削除後もデータベースの履歴は最長7日、別に保管するバックアップは【要確認：保存日数】残ることがあります。復元するときは、削除済みのデータを戻しません。",
      ),
    ),
    section(
      "8. 安全管理",
      paragraph("運営者は、個人情報の漏えいなどを防ぐため、通信の暗号化、園ごとのアクセス制御、権限の確認、操作の記録などの措置をとります。具体的には次のとおりです。"),
      bulletList(
        "取り扱いの決まり：個人情報の取得、利用、保存、削除の方法を決めています。",
        `人の面：運営者は個人です。本文を見るのは、許可を得た不具合対応に限り、期限を決めて見ます。${SUPPORT_VIEW_CONSENT_RULE}`,
        "物の面：サーバーは外部の事業者の設備を使い、運営者の端末にはパスワードと画面ロックをかけています。",
        "技術の面：通信の暗号化、園ごとのアクセス制御、管理用の画面の2段階認証、操作の記録を行っています。",
        "園の AI の API キー：暗号化して保管し、暗号化の鍵はデータベースとは別の場所に置きます。登録した後は、画面にも表示しません。鍵を管理する運営者は、仕組みの上ではキーを読める立場にありますが、AI の機能の提供とキーの確認のほかには使いません。",
        [
          "外国の事業者の利用：第4項の事業者は米国の事業者です。米国の個人情報の保護の制度を確かめたうえで、必要な措置をとっています。",
          LINE_BREAK,
          "【要確認：運営者の端末・管理画面の2段階認証が実態どおりか、Resend の拠点国】",
        ],
      ),
    ),
    section(
      "9. 開示などの請求",
      orderedList(
        "本人は、自分の個人情報の開示、訂正、削除、利用の停止などを求められます。第10項の窓口にご連絡ください。本人であることを確認したうえで、法令に従って対応します。",
        "自分の履歴は、本サービスの画面から書き出したり削除したりできます。",
        "規約とプライバシーポリシーへの同意は、設定画面から撤回できます。撤回するとログアウトし、再び同意するまで本サービスを使えません。アカウントとデータは残ります。",
      ),
    ),
    section("10. お問い合わせ窓口", CONTACT),
    section(
      "11. このポリシーの変更",
      paragraph("運営者は、このポリシーを変更することがあります。大事な変更の場合は、施行日の前に本サービス上でお知らせし、改めて同意をお願いします。"),
    ),
  ],
};

export const LEGAL_DOCUMENT_BODIES: Readonly<Record<ConsentDocumentKind, LegalDocumentBody>> = {
  terms: TERMS,
  privacy: PRIVACY,
};
