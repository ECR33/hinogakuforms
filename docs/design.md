# hinogakuforms: 受付・申込みフォームの設計

実行手順は `docs/runbook.md`。この文書は「何を・なぜ作るか」の正。

対象: 学校行事などの受付・申込み（参加者150人／受付20分を想定）。
目的: Googleフォームでは実現できない記入者フレンドリなフォームを作り、**データが加工不要で
既存システム(slack2mail / hinotike)の機構そのまま使える形**にする。認証の範囲は **slack2mail と同じ**(テナント会員 = 役員)。

---

## 1. 設計方針（既存システムとの関係）

| 層 | 採用 | 理由 |
|---|---|---|
| アプリ | Nuxt 4 + Nitro を Cloudflare Workers に deploy（`wrangler.jsonc` は nodejs_compat） | 認証・Sheetsクライアント・エラー見せ方が hinotike と同じ流用できる |
| 認証 | **slack2mail と同一の Supabase プロジェクト**を共有(同じ Google OAuth client)。認可の根は**テナント会員**(`tenant_users` の RLS = `is_member_of_tenant`) | slack2mail と同じ「役員だけが使える」範囲をそのまま流用。hinotike の `public.is_registered_user()`(会員全体の登録リスト)は**別プロジェクトなので使わない**。新規テーブル 0 |
| テナント | **slack2mail の `tenants` / `tenant_users` をそのまま使う**: URL は `/t/<slug>/…`、**`slug` をキーにする**(`tenants_slug_key` UNIQUE + 書式チェック + `reserved_slugs` の trigger 済み)。1テナント = そのテナントが実施するイベントの集合。Google のサービスアカウントは**当面 1つ共用**(鍵のテナント分離は後で) | 権限の分離・ブランド表示(`brand_name`/`brand_icon_url`)・slack2mail の `event_config`(テナント単位)への対応が 1対1になる。テナントテーブルは作らない(既存を読むだけ) |
| データ | Google Spreadsheet のみ（回答も設定もシート） | フォーム内容テーブルも設定テーブルも持たない |
| 直後の確認メール | **slack2mail VM 上の薄い中継コンテナ**(`mail-relay/`)経由で送信。受付確認 + 記入内容 + QR添付 | Workers は raw TCP/SMTP を持たないため nodemailer が動かない。同じ差出人・同じ到達性を使い、PII を第三者に預託しない |
| 後日の案内 | このアプリでは送らない。一覧を slack2mail に取込み、人が本文を作って送信（QR添付機能あり） | 状況応じた本文が作れる。一律の自動メールより良い |

### データの正
- 記入データ → シート（`submission` / `repeats`）
- フォーム設定 → シート（`meta` / `form` / `options`）
- フォーム一覧 → シート（カタログ帳簿）
- Supabase は認証用の既存テーブルだけ。**新規テーブルを作らない。**
- メール送信状態もシート（`submission` の「確認メール」列）に書く。KV・DBテーブルは作らない。

---

## 2. スプレッドシート構成

### 帳簿の割り当て
- **カタログ帳簿**（1つ、固定 ID を Worker の var `CATALOG_SPREADSHEET_ID` に置く）
  - `events` タブ: `tenant_slug | event_code | title | status | spreadsheet_id | created_at | updated_at | updated_by`（`shared/catalog.ts` の `CATALOG_HEADER`）
  - `status`: `draft | open | closed`（公開制御。`closed` は記入を受け付けない。**公開可否の正はカタログ行**で、`meta.status` は保存時にカタログへ同期される）
  - `tenant_slug` は slack2mail の `tenants.slug` を**キーとして**使う（DB 側で UNIQUE・書式 `^[a-z0-9]+(-[a-z0-9]+)*$`(3〜63)・`reserved_slugs` trigger が担保済み）。`tenant_id`(uuid)は列に持たず、必要な場合 ガード/取込みが `tenants` から slug で解決する(1往復)。
  - 1テナント = そのテナントが実施するイベントの集合。イベント一覧は `tenant_slug` で絞る(自分のテナントのイベントだけ見える)。
  - `event_code` の一意性は**テナント内**で決める（`tenant_slug + event_code` がキー。別テナントに同じ code を作れる）。書式 `^[a-z][a-z0-9_]{1,31}$`。
  - 申込番号は**イベント内の数値連番**（接頭辞なし）。slack2mail の `event_data` の一意キーは `(tenant_id, event_name, data_id)`（`data_id` は text）でテナント・イベント単位に分離済みなので接頭辞は不要。`numerical_data_id` は**並び替え用の generated 列**で、`data_id` が全数字のときだけ値を持ち、それ以外は NULL（`ORDER BY email_addr, numerical_data_id DESC NULLS LAST, data_id DESC`）。接頭辞を付けると NULL になり**文字列順へフォールバックする**（数値の新しい順を失うが、エラーにはならない）。番号単独ではテナント・イベントをまたいで一意にならないため、**正体の特定は常に QR payload（`tenant|code|番号`）で行う**（§4 参照）
- **イベント帳簿**（1フォーム1帳簿、名前 `hinogakuforms-<slug>-<code>`）
  - `meta` / `form` / `options` / `submission` / `repeats`（`shared/seed.ts` の `EVENT_TABS`）

1イベント1帳簿を選ぶ理由: 共有・寿命・権限がイベント単位で扱える。帳簿名を短いプログラム名にできる（Googleフォームの「フォームタイトルがシートタイトルになる」問題を回避）。画面タイトルは `meta.title`。

### `meta` タブ（key/value 2列）
```
title | description | status | deadline | thankyou_text | closed_text | max_repeat_rows | send_mail | mail_from | mail_kind | invite_text | correction_days
```
固定 key に加えて `frame_if.<枠名>`（枠自体の表示条件）と `frame_in.<繰り返し枠名>`（繰り返し枠の入れ子先）の動的 key も同じ tab に書く。
人間が Sheets から直接編集できる形にする（アプリの保存も同じ key/value を書く）。

表示シーン（上部3段 = 記入画面 / 完了系 = 送信後）:
| key | 出る場所 |
|---|---|
| `title` | 記入画面の h1（+ 確認メールの「イベント: …」行） |
| `description` | h1 の直下の枠（灰色カード）。フォームの説明・注意事項・案内（textarea。複数行は改行そのまま表示。旧 `form_note`＝「フォーム上部の注意書き」は目的が重複するためここに統合） |
| `deadline` | h1 下の小さな「締切: …」行（運営表示用）。**`YYYY-MM-DD` または `YYYY-MM-DD HH:mm`（日本時間）なら過ぎると自動クローズ**（§4-2）。builder は**日時型 input**（日付＋任意の時刻。設定済み/未設定が画面に出る）。書式が読めない旧自由テキストは表示のみで強制しない |
| `thankyou_text` | 送信完了ブロック + 確認メール本文の末尾（textarea。改行そのまま表示） |
| `closed_text` | status=closed のフォームに訪問した人への案内（textarea。改行そのまま表示）。空なら既定文言「受付は終了しました。ご協力ありがとうございました。」（`DEFAULT_CLOSED_TEXT`）。項目構成は公開しない |
| `status` | 公開可否（draft/open/closed）。上部には出ない |
| `max_repeat_rows` | 繰り返し行数の**全枠合計**上限（`frame_max` とは別枠の全体上限） |
| `send_mail` | 確認メールを送るか（`true`/`false`。builder のチェックボックス。true なら宛先「メール」欄をシステム欄として必須検証 `mail_item_*`）。§4 |
| `mail_from` | 確認メールの差出人住所（任意。空なら中継がテナントの既定アカウント `mail_account.default=true` で送信）。builder の差出人ドロップダウン（`GET /api/mail-accounts`）で `mail_account` から選ぶ。書式不正は検証 `mail_from_invalid` |
| `mail_kind` | 確認メールの種類（`invitation`（**既定**・招待状: QR 付き受付券・完了画面にも QR）/ `confirmation`（受付通知: 入力内容のコピーのみ・QR なし。情報収集のみの用途向け））。`send_mail=true` のときだけ意味を持つ。key 未設定・不正値は `invitation` に倒す |
| `invite_text` | 招待状（mail_kind=invitation）本文のQR案内メッセージ（任意。空なら既定文言「お申し込みありがとうございます。当日は添付のQRコードをご提示ください。」=`DEFAULT_INVITE_TEXT`）。builder の「招待状のメッセージ」欄 |
| `correction_days` | 訂正受付期間（日数・任意）。クローズ後（締切超過の自動クローズ含む）から何日間は**受付コード入力で訂正（再提出）**できるか。1以上の整数のみ有効（空・0以下・非数値は**訂正受付なし** = 運営者のオフスイッチ）。締切の書式が読めなければ訂正受付も開かない（`shared/schema.ts` の `parseDeadline` / `correctionWindowOpen`） |
| `frame_if.<枠名>` | 繰り返し枠・本体枠（出し分け枠）**自体**の表示条件（`key=値1,値2`。動的 key — Sheets から直接書ける）。条件元は本体(submission)の選択肢系の値。成立しない場合、枠は見出し・行（繰り返し）/項目（本体）・追加ボタンともに出ず、その枠の行/項目は検証も保存もされない。枠の rename/削除した場合はこの key も消す。枠名は両スコープで1namespace（同名の repeat 枠と submission 枠を同時には検証が指摘する: `frame_scope_conflict`） |
| `frame_in.<繰り返し枠名>` | その繰り返し枠の**入れ子先**（値 = `<親の出し分け枠名>`。動的 key — 値が空ならルート直下の枠）。親枠（`frame_if.<親>`）が非表示なら、入れ子の枠も（行ごと）表示・検証・保存の対象外。親の条件と併せて自前の `frame_if.<繰り返し枠名>` も持てる（両方成立で表示）。**1階層のみ**（親が出し分け枠の入れ子は不可 — 検証 `frame_in_depth`。key 側が繰り返し枠でないなら `frame_in_unknown`、親が出し分け枠でないなら `frame_in_parent`）。builder では繰り返し枠の⠿を出し分け枠へドロップで入れ子化、本体の流れへドロップ/「外す」で解除 |

`FormPageHeader.vue` が上部3段（タイトル / 説明・注意書き / 締切）を描画し、**公開画面・プレビュー・編集画面のプレビューで同じ表示**になる。プレビューはさらに「完了画面・確認メール（送信後に出る）」と「締切後に訪問した人へ（status=締切）」のブロックを下部に表示する（`thankyou_text` / `closed_text` を確認するため）。

### `form` タブ（1行 = 1部品、19列）
```
key | label | type | required | required_if | visible_if | help | placeholder | group | order | span |
control | min | max | pattern | scope | column | enabled | frame_max
```
（`shared/schema.ts` の `FORM_HEADER` が正。列の追加は推奨・**列名の変更は禁止** — 既存の回答行とずれる）

- `key`: `^[a-z][a-z0-9_]*$`（シートを直接触る人のための安定キー。URL には出ない）
- `type`: `text | textarea | number | email | tel | date | time | select | radio | checkbox | multiopts | section`
  - **`section` = 見出し・説明カード**（記入欄を持たない表示テキスト。`label`=見出し h3、`help`=その下の説明 p（改行そのまま）。「この下に続く入力欄の説明」として機能する）。区切りは原則このカードで積む
- `required` / `required_if`: `required_if` = `key=値1,値2`（表示中かつ条件成立時のみ必須）
- `visible_if`: `key=値1,値2`（非表示の場合、検証・保存もしない。必須チェックもスキップ）
- `group`: 枠名 — 繰り返し枠（`scope=repeat`。空なら名前なしの既定枠）と本体枠（出し分け枠。`scope=submission` で非空なら枠 `frame_if.<枠名>` に所属）の両方に意味を持つ。同一スコープの同名枠は合流。両スコープへの同名枠は書かない（`frame_if.<枠名>` は1 key — 検証が `frame_scope_conflict` を出す）
- `order`: 表示順（空ならシート行順）
- `span`: `1|2|3`（2/3/6カラム、既定 6）
- `control`: `dropdown | radio | chips | inline`。**空可**。空なら type 別の既定（`defaultControl()`）: select→`dropdown`、radio→`radio`、checkbox/multiopts→`checkboxes`、それ以外→`input`。表示の分岐は常にこの解決値を使う（生の `control` 列を見ない）
- `min` / `max`: 数値・日時の範囲
- `pattern`: 正規表現（`select/radio/checkbox/multiopts/section` では使用不可）
- `scope`: `submission | repeat`（既定 submission）
- `column`: 保存列名（空なら`key`）。`submission`/`repeats` の固定列とは別名にする。同名の時はマージして1列
- `enabled`: `false` で入力欄を消す（列は残る）
- `frame_max`: 繰り返し枠の行数上限（枠単位。同一枠の項目は同じ値を書く。本体枠は行数上限を持たない）。`meta.max_repeat_rows`（全枠合計）と併存

### `options` タブ（1行 = 1選択肢）
```
item_key | order | value | label | note | default
```
- `item_key`: `select / radio / checkbox / multiopts` のみ参照
- `value`: 保存される値（シートにも payload にもそのまま書く。自由入力）
- `label`: 人間に見える値（完了画面・確認メール・echo は label を使う）
- `default`: `true` の時、プレビューで初期選択（保存はされない）
- `order`: 参考値にすぎない（**表示順はシート行順**＝options 配列の順で、このフィールドは並び替えに使っていない）。ビルダーの ▲▼ 並べ替え（ChoiceList・ItemEditor）はシート行の位置を入れ替え、このフィールドも新しい並び順（1始まり）に更新する

### `submission` タブ（1行 = 1申込み、固定5列 + 項目列）
```
申込番号 | 送信日時 | メール | 確認メール | 状態 | <項目列…>
```
- `申込番号`: イベント内連番（再接収でも同じ番号。追記しない）
- `確認メール`: `済 | 未送信 | 失敗`（中継の到達結果。再送で更新）
- `状態`: 送信時 `待`（運営側が更新する列。アプリは書かない）
- 列数は A:AZ（52）が上限（固定5 + 項目列。`shared/schema.ts` の `MAX_SHEET_COLUMNS`）

### `repeats` タブ（1行 = 1繰り返し行、固定4列 + 項目列）
```
申込番号 | 連番 | 有効 | ブロック | <項目列…>
```
- `申込番号`: 属する申込の申込番号（submission タブの `申込番号` 列と同値。同一申込の行を紐づけるキー。`submitRun.ts` が書く）
- `連番`: 申込内の行番号（1起点・記入順）。echo ラベルは枠ごとに独立連番を使う（`参加者1`・`子ども2` のようなラベルになる。名前なしの枠なら連番のみ）
- `有効`: `済`（`shared/` 側の `VALID_FLAG`。hinotike の当日登録と同じ構造・§10-4）
- `ブロック`: 枠名（項目の `group` の値。空なら名前なしの枠）
- 繰り返しは**参加者専用ではない**: `scope=repeat` の項目は「繰り返し枠」として任意の目的（子・保護者・物品リストなど）に使える。格納先が repeats タブであることは契約のまま（QR 受付は申込番号列を読むだけなので目的を問わない）

### 書き込み規則（`sheetsClient.writeRows`）
- 行が**減ったら残行を空セルで潰す**（残行が後から読めて ghost 項目になるのを防ぐ）
- 行の**追加のみ**を想定。列名の変更は既存行とずれるため禁止
- 回答シート（submission/repeats）のヘッダーは、設定保存時に**1行目だけ**項目列へ同期する（行データは保持）

---

## 3. 既定レイアウトと編集・微調整

2層構成: **レイアウト** = 全体（グリッド・横幅） / **項目** = 個別入力（キー・型・必須・条件・選択肢）。

### 既定レイアウト
- 6カラムグリッド。`span` 空 = full(6)、`1` = 半幅(3)、`2` = 狭い(2)、`3` = 6
- 区切りは「見出し・説明」カード（`type=section`）で積む。見出しが空なら境界を作らず説明だけのブロック（今のセクションに続く）
- 繰り返し枠（`scope=repeat`）と本体枠（出し分け枠。`scope=submission` + `group`）は本体の流れの任意の位置に描かれる（`compileLayout` が section/repeat/frame を項目順で `units` に交互に並べる。同一スコープの同名枠は初出位置に合流）。本体枠の表示条件は枠自体の `frame_if.<枠名>` — 非表示なら枠丸ごと（項目）が出ず、送信側も検証も保存もしない（選択内容により質問内容を動的に変えるフォームが作りやすい）。繰り返し枠は `frame_in.<枠名>` で出し分け枠の中に入れられる（`LayoutUnit.parent` に親枠名。親が非表示なら行も出ず検証・保存もされない。1階層のみ）
- **新規フォームの初期シートは最小限**: `meta`（title・status=draft・既定 `thankyou_text`・既定 `closed_text`）+ 5タブのヘッダーのみ。項目・カード・選択肢は編集画面で組み立てる（`seedTabRows()`）。開始テンプレを書き込まない理由: テンプレのカードは写像・流用を誘発し、「何から作るか」が分かりにくくなるため、空から積み上げる方が明確


### 編集・微調整
- 編集画面（`/t/<slug>/build/<code>`）は**自作ビルダー**。シート行スキーマをそのまま操作し、6スパングリッド・span・表示条件・必須条件を編集できる。保存は「リスト丸ごと → サーバで検証 → シート書込み」で、シートが唯一の正
- **回答リンク QR**（配荷用）: ビルダーの回答リンク欄の「コピー」ボタンと並ぶ **「QR を表示」トグル**で開閉（既定非表示・開いたときだけ `QrDots` がマウントされ生成、記入作業の邪魔にならないように）。描画は **`app/components/QrDots.vue`**（hinotike からの移植・ドットスタイル: `qrcode` の `QRCode.create` 行列を `shared/utils/qr-dots.ts` の幾何で SVG に描き直す。角丸 finder は走査線比率 1:1:3:1:1 を保つため外部リーダーで読めることを hinotike で実測済み）。DL は描画中 SVG の canvas ラスタライズ（`toPngDataUrl`）。完了画面の受付 QR も同じ `QrDots`。招待状メール添付の QR も mail-relay 側でドットスタイル（`mail-relay/qr-dot-png.mjs` が Node 上で同じ幾何を再現し PNG にエンコード・navy 単色 `#0f172a`・添付契約 `qr.png`/`cid:qr` は変更なし）。code 変更（forms-rename）後は新ページとしてマウントされトグルは閉じた状態（旧 QR は当然無効）
- 公開画面と同じ `FormRenderer` でプレビューする（`/api/form-preview` はキャッシュを bypass し、保存直後の草稿をすぐ見せる）
- 項目の表示条件・必須条件と枠の表示条件は同じ選択式ピッカー（`CondPicker.vue`）で設定する（書式 `key=値1,値2`）
- テキスト入力は `ClearInput.vue`（値があれば ✕ でその場消去）に統一
- 公開制御（draft/open/closed）は編集画面から行い、保存時にカタログ行の `status` へ同期される

---

## 4. 受付フロー

```
GET  /t/<tenant_slug>/f/<event_code>            記入画面（SSR・認証不要）
POST /api/submit                                検証 → 書込み → 中継送信 → 完了（同一ページ）
POST /api/correction                            訂正照合（受付コード → 事前入力済み定義。受付中・クローズ後とも）
```
完了系は専用 URL を持たず、**記入画面と同じページに結果ブロックを描画する**（完了画面・確認メールの文言はプレビューでも確認できる）。

1. **URL は公開・認証なし**。記入者は Google アカウント不要（`/t/<slug>/f/<code>` は認証 middleware のホワイトリスト）。管理ページのみ `tenant_users` の会員必須
2. 公開可否は**カタログ行の `status`**（`open` のみ受付）。URL の tenant とカタログの tenant が不一致なら 404。`closed` は 404 ではなく**受付終了の案内画面**（`closed_text`・未設定なら既定文言）を返す。**締切が自動クローズ**: `meta.deadline` が `YYYY-MM-DD`（当日 23:59 JST）/ `YYYY-MM-DD HH:mm`（日本時間）として読め、過ぎているなら `/api/form`・`/api/submit` ともに閉じ扱い（submit 時に catalog 行を `closed`（updatedBy=`auto-deadline`）へ同期するのは best-effort）。書式不明な deadline は従来どおり表示のみで強制しない
3. **受付コード = 誤り耐性付き表示番号**（`shared/reception.ts`・内部の連番・シート保存・QR payload は不変）:
   - 書式: **8桁の数字** = 先頭1桁（`tenant|code` の djb2 ハッシュから決まる 1–9。**ゼロにならない**ので Excel が先頭 0 を落とさない）+ 連番6桁ゼロ詰め + Luhn チェックデジット1桁。**表示は4桁ずつハイフン区切り（例: 3001-2345）** — ハイフンは4–5桁目の間にのみ入り、末尾のチェックデジット（8桁目）とは混同されない（読み上げ・手書き伝達がしやすい）。保存・QR・内部照合は8桁の数字のまま。入力はハイフン・空白区切りも parse 時に除去して受理（旧8桁表記も互換）
   - **先頭桁の固定**（code 変更・再オープン対策）: 先頭桁は本来 `tenant|code` 由来だが、**ビルダーの「code を変更」（§7 forms-rename）で code が変わると既存の受付コードが照合できなくなる**。そこで **`meta.reception_prefix`（1–9・任意）にフォーム作成時の先頭桁を刻み**（`forms.post.ts` が seeding 時に決定）、submit/correction/confirmMailBody はすべて `prefixOverride` としてこれを参照する。**未設定の既存フォームは従来どおり code 由来**（後方互換）。code 変更はカタログ行の `event_code` だけを差し替え（シート・受付コード・回答データは不変）なので、**旧 code の URL は 404 になり、新 code を知る人だけが新規回答でき、旧申込者は受付コードのまま訂正できる**
   - 入力の見せ方: 1桁打ち違い・隣接置換を Luhn が検出 → 受付側の手入力照合（QR を忘れた人向け）で誤りを弾ける
   - 表示: 完了画面・確認メール・QR 案内はすべて「受付コード」表記（旧「申込番号/受付番号」）。範囲外の連番（0以下・999999超）では空文字 → 連番にフォールバック
4. 受付完了時:
   - `submission` に1行追記（**申込番号 = イベント内連番**。再接収は同じ番号の行を `updateRow` で更新 — 追記すると slack2mail が二度送るため）
   - 繰り返し枠の行を `repeats` に書く（表示条件が成立しない枠の行は書かない。本体枠（出し分け枠）の項目も同様に非表示なら検証も保存もしない。再提出時は、余ったスロットは空に潰す）
   - 中継へ確認メールを同期送信（**タイムアウト 30秒**。到達で `確認メール=済/未送信/失敗` を submission に書く）。**中継不能でも受付は成立** — 後で `/api/resend-mail`（≤20通/リクエスト）で再送する。本文は `mail_kind` で切り替わる（**招待状**（既定）= QR 添付＋`invite_text` のQR案内、**受付通知** = QR なし・本文1行目は「受付コード: 4桁ずつ区切り（例: 3001-2345）」）。申込番号はどちらのモードでも採番する（再送の冪等キーに必要）
   - 完了ブロックに 受付コード・記入内容の echo・確認メール状態・受付 QR 画像（DL ボタン付き・**招待状のときだけ**）・`thankyou_text` を表示
5. **QR の payload = `tenant|code|番号`**（パイプ区切り・`submitRun.ts`）。これは**1申込レコードの一意キー**: `code` はテナント内一意（同一テナントの重複は `forms.post.ts` が 409。`findEvent` は `tenant_slug`+`event_code` の両方で照合）、`番号` はイベント内一意（連番・再提出は同番号更新）。よって **`(tenant, code, 番号)` → ちょうど1行** となり、**誤ったイベントの行に紐づくことはない**（tenant+code がイベントを明示的に特定するため）。**受付側は 3 要素すべてを解釈し `tenant → イベント帳簿 → 行` の順に解決すること。番号だけを照合キーに使うのは禁止**（番号はイベント内一意のため、他イベントの行に当たり得る）。QR の **PNG は中継が生成**し確認メールに `cid:qr` で添付する。完了画面は同じ payload をブラウザ側 `qrcode` パッケージ（動的 import）で PNG 化し、画像＋DL ボタンで表示（§10-13）。生成に失敗した場合のみ payload 文字列へフォールバック。**受付コードからでも検索できる**（QR を忘れた人向け: 手入力の受付コード（ハイフン・空白区切りも可） → Luhn 検証 → 先頭2–7桁目が連番 → `(tenant, code, 連番)` で行を特定。§4-3 参照）
6. **訂正受付**（`correction_days` 設定時・クローズ後からのみ期間制限。受付中は何日でも可）: 記入画面に「受付コードを入力して訂正」UI が出る（受付中の画面ではフォーム上部、クローズ後は締切後案内内）。`POST /api/correction {tenant, code, reception_code}` が **Luhn・先頭桁・連番範囲を検証**し、対応する申込行があれば**事前入力済みの open 応答と同じ形**（layout/options/meta + payload/repeats/existing_no）を返す。画面は訂正モードになり、submit には `existingNo` + `reception_code` を添える（submit 側でも**受付コード = existingNo を再検証** — 客戸端だけを信用しない。受付中・クローズ後とも照合）。クローズ後のみ期間外（締切+correction_days 日経過後）は 403。受付コードと行が一致しなければ 400。**訂正量に上限は設けない**（複雑な訂正でもそのまま受け付ける）
7. **検証は必ずサーバで再実施**（`shared/answers.ts` の `validateSubmission`）。必須・条件必須・選択肢・範囲・書式・行数上限（`frame_max` / `max_repeat_rows` / 列数52）を再検証し、`Issue{code,key,message}` で返す。枠の表示条件（`frame_if`）が成立しない枠の行（繰り返し）/項目（本体）は検証しない。不正なら **400 + 画面に残って再提出できる**
8. **冪等**: `nonce`（必須・10分 TTL の isolate メモリ）。同じ nonce は再実行せず前回結果を返す
9. **レート制限**（滑り窓・isolate メモリ・持久化しない）: `ip|tenant|ip` **10/min**、`email|tenant|email` **5/min**（メール key は項目 `mail` の値。heuristics であり、正はシーートの正規化値。ウィンドウは isolate ごとのため、本番のマルチインスタンス環境では実効値は isolate 単位になる — 必要なら Cloudflare 側のルールで補強する）
10. **Turnstile**（`NUXT_TURNSTILE_SECRET_KEY` 未設定の環境では検証を skip。現状維持・本番も skip（§10-15））
11. 正規化（`shared/answers.ts`）: 氏名・住所は **NFC + 全角正規化**、メール・電話・日時は trim のみ。数値・日時は型検証してから保存。選択肢は **label でなく value を保存**（sheet にも slack2mail にも同じ値が書く）
12. **echo（完了画面・メール本文の基）は正規化値から組み立てる**（`shared/rows.ts`）: 選択肢は label・繰り返し行は枠名+連番のラベル（`子ども1` 等）。空値の行はスキップ（再送の `echoFromRow` も同じ規則 — 非表示枠の項目など保存されない項目は本文に出ない）。メール本文は `submitRun.ts` の `confirmMailBody()`（番号行・イベント・echo・QR案内（招待状のみ `invite_text`）・thankyou_text）

### メール中継サービス（`mail-relay/`・slack2mail VM の追加コンテナ）
Workers は SMTP を直接叩かない（VM の SMTP 設定・IMAP Sent 運用を流用）。中継は**薄い HTTP コンテナ**:

- `POST /send` — JSON `{to, subject, body, html?, from, tenant, id, qr?}` + ヘッダー `x-relay-signature`（**raw body の HMAC-SHA256**、鍵 = `RELAY_KEY`）
- 検証: HMAC 不一致 401 / ペイロード不正 400（`to` メール書式、`subject` ≤200字、`body` ≤40,000字、`id` ≤128字（冪等キー）、`tenant` slug 書式、`qr` ≤512字、`from` は任意（空・省略可。書くならメール書式かつ ∈ `RELAY_ALLOWED_FROM`（空=全て許可））、**ペイロード ≤64KB**）/ 通・時上限・同一宛先レート 429
- **冪等**: 同じ `id` は24h 以内に再送すると cached 結果を返す（送信しない）
- SMTP/IMAP 設定は**Supabase から解決**（service role で読む）: `tenants(slug→id)` → `mail_account(from 住所 or default)` → `mail_server(available)`。**中継に SMTP 設定を env で持たない**（slack2mail の運用の正を共有するため）
- **差出人はフォーム単位**: `from` = フォーム meta の `mail_from`（slack2mail のサーバ定義ページが登録する `mail_account` の住所を builder のドロップダウンで選択）。**空なら `default=true` のテナント既定アカウント**で送信する。`RELAY_ALLOWED_FROM` は任意の締め（テナントの差出人一覧で絞る）
- QR: payload `qr` 文字列から PNG を生成し `cid:qr` 添付（HTML の `<img src="cid:qr">` を参照）。`qr` は**招待状（mail_kind=invitation）のときだけ** Workers が送る（受付通知では添付しない）
- 送信は**直列**（1件ずつ。SMTP 同時接続上限への配慮）。IMAP「Sent」書込みは**失敗しても SMTP 成功を壊さない**（証跡。フォルダは `RELAY_IMAP_FOLDER`）
- 上限（§10-9・現行値維持）: `RELAY_MAX_PER_HOUR` 200通/h、`RELAY_SAME_TO_MS` 同一宛先 60,000ms
- Workers 側（`server/utils/mailRelay.ts`）: secret `MAIL_RELAY_URL` / `MAIL_RELAY_KEY`（+ テナント単位の差出人フォールバック `MAIL_RELAY_FROM`。フォームごとの `meta.mail_from` が優先、両方とも無ければ '' = 中継が既定アカウントで解決）。**env が無い環境では送信せず `確認メール=未送信` で先に進む**（受付を壊さない）
- 再送（`/api/resend-mail`・テナント会員）: `確認メール=未送信/失敗` の行を ≤20通/リクエスト、冪等 id は `resend:<slug>:<code>:<番号>`

---

## 5. 設定エディタ・公開（tenant_users 役員）

- **公開・草稿の編集は `tenant_users` の会員のみ**（`requireTenantMembership`: `tenant_users?tenant_id=eq.<id>` が1行でも返れば役員。RLS が他テナントの membership を見えないため、**この1往復が認可の正**）
- 編集系エンドポイントは全て membership を確認する（`form-config` / `forms` / `resend-mail` / `form-preview` / `me`）
- 未ログイン → `/login`（Google OAuth・slack2mail と同一 client）、ログイン済みだが会員でない → `/unauthorized`、URL の slug が実在しない → 404
- **dev は slack2mail の認証を通さない**（`FIXTURES=1`）: 実 Supabase の `tenants`/`tenant_users` は読まない・書かない。仮テナント **`devpt`** を fixture 側に置き、middleware がログインなしで会員扱いにする（`/api/me` も devpt を返す）。dev 用テナントを slack2mail の実 `tenants` に作らない（本番の一覧が汚れるため）
- 管理画面のデータ操作は fixture store（`/tmp/hinogakuforms-fixtures.json`・`FIXTURE_DIR` で変更可）に対し、**dev 起動時に自動初期化**される（カタログ + `devpt/demo` フォーム（open・最小シート））。書込み先を誤らないための隔離
- 本番のテナント slug は **`hinogaku`**（slack2mail の `tenants` に既存。新設不要）。catalog に書くのは slug だけ（`tenant_id` はランタイム解決）

---

## 6. 後日の案内（slack2mail 取込み）

このアプリでは送らない。設計は slack2mail 側（別リポジトリ）の変更大き:

1. カタログの `events` 行を**読める状態**にする（シート ID + 共有。§10-1）
2. 受付一覧: `submission` を読み、各行 = 1申込み（`repeats` は行を束ねる）。**`data_id` = `申込番号`**（数値）
3. **matrix 専用の列・設定は不要**: 年・組は通常の項目列として書く（他の選択肢項目と同じ）。slack2mail は列名で読むため、2つの通常列で従来動作と変わらない
4. 後日メールの QR 添付: `qr payload = tenant|code|番号` を **PNG 化**して添付。確認メールと同じ生成器を使う
5. **申込番号の衝突**は `(tenant_id, event_code)` 単位。slack2mail の `event_data` 一意キーは `(tenant_id, event_name, data_id)` で既に分離済み → アプリ側は**接頭辞なしの連番のままでよい**
6. `event_name` は `meta.title`（または `event_code`）で固定

---

## 7. API 契約（Nitro・`server/api/`）

| method | path | 用途 | 認証 |
|---|---|---|---|
| GET | `/api/form?tenant=&code=` | 公開フォーム定義（`layout`・`options`・`meta`（`thankyou_text` 含む）・`frame_ifs`・`frame_parents` 込み）。catalog と tenant 照合・不一致 404・`open` のみ。**締切超過なら自動クローズ**（§4-2）。`closed` は**受付終了の案内だけ**（title・description・deadline・`closed_text`・`correction_open`（訂正受付期間内のか）。項目構成・選択肢は載せない）を 200 で返す。**レート制限**（IP×テナント 20/min・公開 URL による定義の丸ごと取得・Sheets 消費の防止。1ページ表示=1リクエスト） | なし（レート制限のみ） |
| POST | `/api/submit` | 送信（§4）。`{tenant, code, items, repeats, nonce, existingNo?, reception_code?, turnstile?}（reception_code が渡ってきたら existingNo との一致をサーバで検証・受付中も）` | なし（レート・nonce・Turnstile） |
| POST | `/api/correction` | 訂正照合（§4-6）。`{tenant, code, reception_code}`。Luhn・先頭桁・連番範囲を検証し、申込行があれば事前入力済みの open 応答と同じ形（layout/options/meta + payload/repeats/existing_no）を返す。**受付中は常に可**・クローズ後は訂正期間内のみ（期間外 403）・コード不正/行なし 400 | レート制限（IP×テナント 10/min・受付コード列挙によるデータ取得の防止） |
| GET | `/api/me` | 自分のテナント一覧（テナント選択画面用） | ログイン |
| GET | `/api/forms?tenant=` | テナントのフォーム一覧（カタログ）。`updated_at` 降順 | 会員 |
| POST | `/api/forms` | 作成 `{tenant, code, title, spreadsheet_id}` → **手動作成済みの帳簿シート**を SA で確認し、不足タブ（meta/form/options/submission/repeats）を自動追加 + 初期行 seeding + カタログ行（draft）。`spreadsheet_id` は URL からも抜く。**必須**（dev のみ fixture で自動作成可）。code 重複 409。§10-16 | 会員 |
| DELETE | `/api/forms?tenant=&code=` | **ソフト削除**: カタログ行だけを消す（一覧・記入画面から消える。`code` は再利用可）。帳簿スプレッドシートは Drive に残る（回答データ・QR 受付の元は消えない。復元は Sheets で行を書き戻す） | 会員 |
| POST | `/api/forms-rename` | **code 変更**: `{tenant, code, new_code}` → カタログ行の `event_code`（と updated_by/updated_at）だけを差し替え。シート・受付コード・回答データは不変。**旧 code の URL は 404 になる**（再オープン時に新リンクを知りたい人だけが回答できる）。new_code は書式検証（EVENT_CODE_PATTERN）・他行と重複なら 409・同一 code なら 400。`meta.reception_prefix` が先頭桁を固定しているので**既存の受付コードは訂正照合として有効なまま**（§4-3）。成功時は新 code のビルダー URL を返す（画面側で遷移） | 会員 |
| POST | `/api/form-config` | 設定保存 `{tenant, code, meta, frame_ifs, frame_parents, items, options}`（リスト丸ごと）。`validateDefinition` 通過後にのみ sheets 書込み → 回答シート1行目をヘッダー同期 → `meta.status` とカタログ status 同期 → フォームキャッシュ無効化。**`meta.reception_prefix` はビルダーから送られないため、未指定時は現行値を引き継ぐ**（保存で先頭桁の固定が消えない） | 会員 |
| GET | `/api/form-preview?tenant=&code=` | 草稿プレビュー定義（status 関係なく読む・キャッシュ bypass） | 会員 |
| POST | `/api/resend-mail` | 確認メール再送（`確認メール=未送信/失敗` の行を ≤20通） | 会員 |
| GET | `/api/mail-accounts?tenant=` | 差出人アカウント一覧（`mail_account` = slack2mail のサーバ定義ページが登録するテーブル。name/email_addr のみ・password は返さない・既定が先頭）。builder の差出人ドロップダウン用。dev は fixture | 会員 |

- **列の追加・削除は `form-config` の items リストで表現する**（専用エンドポイントは持たない）。保存時に submission/repeats のヘッダーが同期される
- tenant は全 API の引数。membership は slug → `tenant_id` 解決後に照合
- 公開定義（`form`）は 60秒 のキャッシュ（catalog・フォーム定義とも）。**保存時に変化を検知して即時無効化**（`invalidateFormCache`）+ 短 TTL で Sheets からの直接編集も拾う
- 失敗時の `statusMessage` は機械可読な reason、詳細は `data.issues`（`Issue{code,key,message}`）
- 認証コールバックは `/api/auth-callback`（`login.vue` の `signInWithOAuth` の `redirectTo` 兼 `server/api/auth-callback.ts` で code をセッションに交換）。`redirect:false` のためコールバックルートは自前実装。Supabase の Redirect URLs に常にこのパスを登録する

---

## 8. 動作保証（Cloudflare Workers Free 枠・追加課金 0 円）

| 対象 | 制約 | 設計的回答 |
|---|---|---|
| CPU | 1ms/click（CPU-bound） | **CPU 高処理なし**（検証・正規化・レイアウトは O(小)）。Sheets I/O・HMAC・SMTP は I/O-bound |
| メモリ | 128MB/isolate | 1ページ＝数KB のフォーム定義。ページ内集約の回答 payload。レート窓・nonce・冪等は **TTL 付き Map で掃除**（上限数） |
| サブルーチン | あり（I/O 並列） | `batchGet`（meta+form+options+catalog）/ 送信時の複数 append を **1 batch に集約** |
| データベース | なし | **Google Spreadsheet が正**。状態なし。KV 不要 |
| メール送信 | Workers は raw TCP/SMTP 不可 | **中継コンテナ**（§4）。受付は中継不能でも成立 |
| Cron | あり | 不要（Polling・定期処理なし） |
| アイドル | CPU 0 | 受付イベント中のみアクティブ |

---

## 9. 個人情報と保存（厳守）

- **氏名・メール・電話番号・住所は Google Spreadsheet にだけ保存**（Sheets は DLP 対象外）。Worker のログ・分析・外部サービスへ **一切出さない**
- メール本文は**中継コンテナ内**で組み立て（ Workers→中継 は HMAC 署名済み最小ペイロード）
- 確認メールは**受付イベント中のみ**送信。後日の案内は slack2mail が人手で送る（このアプリでは送らない）
- 送信済みメールは中継の IMAP「Sent」に証跡を残す（オプション。消すなら中継側で無効化）
- 添付 QR・完了画面の QR は**申込者ローカル**（`tenant|code|番号`）。サーバー側 stored 写真なし
- 完了画面・echo は正規化値から組み立て（表示時だけラベル化。シートは value を持つ）

---

## 10. 設計上の決定

この実装を形作るにあたって下した決定。本文中の番号参照（§10-N）はここを指す。

| # | 項目 | 決定・採用方針 |
|---|---|---|
| 1 | サービスアカウントと帳簿 | SA アドレスは slack2mail が使うものと同一（`tenant_google_credentials.service_account_email` も同じ住所）。**SA はストレージ容量を持たないため帳簿を自動作成できない** — 帳簿は手動作成 → SA が所属する Google グループに編集者共有する運用（詳細は §10-16）。catalog 帳簿 `hinogakuforms_catalog`（ID は var `CATALOG_SPREADSHEET_ID`・`events` タブ） |
| 2 | matrix（年×組）コントロール | **削除**。年・組は通常の dropdown 2項目で表現する（汎用優先: 年・組の軸はハードコードで結合がなく、2 dropdown と機能的に等しい。slack2mail は列名で読むため 2列でも従来動作と変わらない） |
| 3 | 再提出時の名寄せ | 名寄せは行わない（現行は `existingNo` で同番号更新） |
| 4 | `repeats` の「有効」列の語 | `済`（`VALID_FLAG`）。hinotike の既定 `SCAN_FLAG_VALUE='済'` および本番 scan_modes（チケット配布・チェックイン）のリテラルと同一 |
| 5 | 認可のテナント対応 | 本番 `hinogaku`（slack2mail `tenants` 既存）/ dev `devpt`（fixture）。§5 |
| 6 | 申込番号 | 接頭辞なしの数値連番（§2・§6-5）。`append` の応答行番号から採番 |
| 7 | dev のテナント・認証 | `devpt` fixture + middleware の membership モック（§5）。実 Supabase には作らない |
| 8 | 開始テンプレ | 書き込まない（§3）。新規フォームは meta + ヘッダーのみ |
| 9 | SMTP 送信上限 | `RELAY_MAX_PER_HOUR=200` / `RELAY_SAME_TO_MS=60000`。slack2mail の実績（全期間1,168通・直近30日192通 ≈6通/日）に対して現行値は数十倍の余裕があり維持 |
| 10 | 中継の hostname・`RELAY_ALLOWED_FROM` | hostname・パス（`/send`）はデプロイ環境で決める（cloudflared トンネルの ingress に設定）。`RELAY_ALLOWED_FROM` は空＝全て許可（差出人はフォームごとに `meta.mail_from` で選ぶため）。`/health` はトンネル非公開（外部監視が要ったら ingress に1行追加） |
| 11 | HMAC 鍵の配布・ローテーション | `MAIL_RELAY_KEY`（Worker secret）= 中継 `RELAY_KEY`・64桁16進（256bit）。ローテーション手順は runbook §4（openssl rand 生成 → **両側連続**更新 → 実送信確認。乖離時は「未送信/失敗」+ 再送 API で復旧）。dev は固定値で可 |
| 12 | 確認メール本文 | meta の `mail_kind`（`invitation`=既定・招待状: QR 添付 / `confirmation`=受付通知: QR なし）と `invite_text`（招待状のQR案内・空なら既定文言）で本文を切り替え。運営者は builder から編集可（brand_name の使用等も欄で対応可・コード変更不要） |
| 13 | 完了画面の QR 表示 | payload をブラウザ側 `qrcode`（動的 import）で PNG 化し表示＋DL ボタン（確認メール添付と同一内容）。失敗時のみ payload 文字列へフォールバック |
| 14 | 認証コールバック | `/api/auth-callback` は自前ルート（`redirect:false` のため必須）。Supabase の Redirect URLs に常にこのパスを登録する |
| 15 | Turnstile | **skip**。bot 抑止は nonce・レート制限・中継上限に任せる。有効化は siteKey＋secret＋ウィジェット実装のセットが必要（secret だけ設定すると全送信 403）。spam の兆候や大規模締切の予定が出たら再検討 |
| 16 | 帳簿スプレッドシートの作成主体 | **手動作成＋グループ共有＋ID 登録** を採用。作成者が Google Spreadsheet を手動作成 → SA が所属する Google グループに編集者共有 → `/api/forms` に URL/ID を登録。システム側は `ensureSheets()`（batchUpdate addSheet）で不足タブだけ追加し初期行を seedingする（**ファイル作成ではないため SA の容量制限の影響を受けない**）。`createSpreadsheet()` は dev/fixture 用のみ。catalog も同じ手動作成（§10-1）。イベント帳簿はフォーム単位（1フォーム=1 spreadsheet）の設計を維持 |

---

## 11. 実装の当たり（コードの地図）

| 関心 | 場所 |
|---|---|
| シート行 ⇄ 定義・検証 | `shared/schema.ts`（`FORM_HEADER` / `parseFormRows` / `validateDefinition` / `frameLimits`） |
| レイアウト解決 | `shared/layout.ts`（`compileLayout` → `units` / `defaultControl`） |
| 回答の正規化・検証・echo | `shared/answers.ts`（`validateSubmission`）/ `shared/rows.ts`（行組み立て・`buildEcho`） |
| カタログ契約 | `shared/catalog.ts`（`CATALOG_HEADER` / slug・code 書式） |
| 初期シート | `shared/seed.ts`（`EVENT_TABS` / `seedTabRows` / `metaTabRows`） |
| Sheets I/O | `server/utils/sheetsClient.ts`（JWT 自己署名・batchGet/append/update/create）/ `sheetStore.ts`（GoogleStore ⇄ FixtureStore・`FIXTURES`） |
| 読み込み・キャッシュ | `server/utils/catalog.ts`（60s）/ `formRead.ts`（60s・プレビュー bypass） |
| 認証 | `server/utils/auth.ts`（membership・dev モック）/ `app/middleware/auth.global.ts`（ホワイトリスト） |
| 送信本体 | `server/utils/submitRun.ts`（採番・同番号更新・確認メール状態） |
| 中継クライアント | `server/utils/mailRelay.ts`（HMAC 署名・未設定なら未送信） |
| 中継サービス | `mail-relay/`（`lib.mjs` 純粋ロジック + `server.mjs` HTTP + `Dockerfile`） |
| 制限 | `server/utils/rateLimit.ts`（滑り窓）/ `turnstile.ts` |
| API | `server/api/`（14エンドポイント・§7） |
| 画面 | `app/pages/`（index / login / select-tenant / unauthorized / `t/[slug]/` 一覧・`f/[code]` 記入・`build/[code]` ビルダー）+ `app/layouts/`（default / builder / public） |
| 描画 | `app/components/`（`FormPageHeader` / `FormRenderer` / `FormField` / `ItemEditor` / `CondPicker` / `ClearInput`） |
| テスト | `test/`（107件: スキーマ・レイアウト・正規化・検証・submit・カタログ・store・受付コード（Luhn）・締切ヘルパー・seed）+ `mail-relay/test/`（11件: 署名・ペイロード検証・レート・冪等・QR ドット描画） |
| 本番 setup | カタログ帳簿は手動作成 → ID を var `CATALOG_SPREADSHEET_ID` に登録（runbook §3）。SA 鍵は slack2mail と同じ |
