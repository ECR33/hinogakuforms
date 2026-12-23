# 実行手順（dev / テスト / 本番）

設計の根拠は `docs/design.md`。この文書は「どう動かすか」を書く。
fixture は dev 起動時に自動初期化され、中継の SMTP 設定は Supabase から解決されるため、別途のシードスクリプトやメールテスト環境（mailpit 等）は不要。

## 1. dev（ローカル）

```bash
npm install --legacy-peer-deps      # ルート（Nuxt）。@form-create 等の peer 衝突を回避
npm run dev                          # .env.development を読んで http://localhost:3000
```

- `.env.development` は **`FIXTURES=1`**（認証モック `devpt` + FixtureStore）。実 Supabase の `tenants`/`tenant_users` も実スプレッドシートも触らない
- fixture は **dev 初回起動時に自動初期化**される（`server/plugins/fixtures.ts` → 仮カタログ + `devpt/demo` フォーム（open・最小シート））。保存先は `/tmp/hinogakuforms-fixtures.json`（`FIXTURE_DIR` で変更可）。消したければファイルを削除するだけ
- 認証は通らない: middleware が `devpt` を membership モックで扱う（ログイン不要で管理・編集できる）
- 確認:
  - 一覧 `http://localhost:3000/t/devpt` → 編集 `http://localhost:3000/t/devpt/build/demo`（自作ビルダー。プレビュー → 保存）
  - 記入 `http://localhost:3000/t/devpt/f/demo` → 送信 → 同一ページに完了ブロック（申込番号・echo・確認メール状態・QR payload）
- 確認メール: `MAIL_RELAY_URL` / `MAIL_RELAY_KEY` が無い環境では**送信せず `確認メール=未送信` で受付は成立する**（設計どおりの劣化）。中継込みで確認するには本番中継か、下記「中継のローカル起動」を使う
- スタイルは Tailwind v4（`app/assets/css/main.css` + nuxt.config の vite postcss）

### 中継のローカル起動（確認メールまで見る場合）

```bash
npm --prefix mail-relay install
RELAY_KEY=<Workers と同じ値> \
NUXT_SUPABASE_PROJECT_URL=https://<project ref>.supabase.co \
NUXT_SUPABASE_SERVICE_ROLE=<service role key> \
RELAY_ALLOWED_FROM=<許可する差出人アドレス> \
npm --prefix mail-relay start       # :8080 で listen
```

SMTP/IMAP 設定は slack2mail の Supabase（`mail_account` / `mail_server`）から解決されるため、**中継に SMTP の env は不要**。実 SMTP に届くため、dev では送信先（`RELAY_ALLOWED_FROM`）を自分の送信先に絞って使う。Worker 側には `.env.development` に `MAIL_RELAY_URL=http://127.0.0.1:8080/send` と `MAIL_RELAY_KEY=<同一鍵>` を追加する。

## 2. テスト（smoke / unit）

```bash
npm run test          # ユニット/統合 107件（スキーマ・レイアウト・正規化・submit・カタログ・store・受付コード・締切・seed）
npm --prefix mail-relay test   # 中継ロジック 11件（HMAC 署名・ペイロード検証・レート・冪等・QR ドット描画）
npm run typecheck     # tsc --noEmit（app 含む）
npm run typecheck:app # nuxt typecheck（必要時のみ）
npm run build         # 本番ビルド（.output/）
```

- 中継の実送信確認は mail-relay のテスト + 上記「中継のローカル起動」での手確認（mailpit は使わない — 中継は実 SMTP か Supabase 解決の送信先しかならせない）
- 確認項目: ① 確認メールに件名・宛先・QR（`cid:qr` inline）が届く ② 署名なし/不正署名の POST は 401 ③ 同じ `id` の再送は cached（再送信しない） ④ レート超過は 429

## 3. 本番（Cloudflare Workers + 中継）

```bash
# 0. カタログ帳簿は**手動で作成**する（SA にストレージ容量がないため自動作成不可・design §10-16）
#   手順: ① Google Sheets でスプレッドシートを新規作成 ② タブ名を events に
#         ③ サービスアカウント（SA）が所属する Google グループに「編集者」として共有
#         ④ URL（…/spreadsheets/d/<ID>/edit）から ID を控える
#    カタログ帳簿「hinogakuforms_catalog」は作成済み（ID は CATALOG_SPREADSHEET_ID var に登録・events タブ・ヘッダー済み）
#   ※ イベント帳簿も同じ手順。フォーム作成画面に URL/ID を貼ると、システムが不足タブと初期行を自動で追加する
#   ⚠ 既存帳簿のコピーを指定して「作成」すると、seeding で meta/form/options/submission/repeats の
#     全タブが初期値で**上書き**される（コピーした中身は消える）。構成ごと複製したい場合は
#     **複製機能**（`POST /api/forms-duplicate`・フォーム一覧の各行の「複製」ボタン）を使う:
#     元 code・新 code・**手動作成＋共有済みの新シート**の URL/ID・名前（空なら元の名前）を指定。
#     新フォームは草稿（draft）・締切空で始まり、回答データはコピーされない（meta/form/options 定義のみ複製）。
#     元の同じシートを指定すると 400 で拒否（上書き事故防止）。
#     手動での移植も可（旧帳簿の meta/form/options を新帳簿へ貼り付け → ビルダーで保存），ただし複製機能を推奨
#     消したコピーは Sheets「履歴のバージョン」で復元可

# 1. ビルド & デプロイ
npm run build
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON   # slack2mail と同じ SA 鍵
npx wrangler secret put MAIL_RELAY_URL                # 中継先 URL（hostname はデプロイ環境で決める）
npx wrangler secret put MAIL_RELAY_KEY                # 中継 RELAY_KEY と同一（design §10-11）
npx wrangler deploy
# var: CATALOG_SPREADSHEET_ID（手順0の ID。wrangler.jsonc の vars に登録済み）
# 任意: NUXT_TURNSTILE_SECRET_KEY（未設定なら検証 skip）
```

### デプロイ前の準備
- Supabase プロジェクト（slack2mail と同一）の **Redirect URLs** に `https://<本番ドメイン>/api/auth-callback` を追加（Google OAuth client は slack2mail のものを再利用）
- カタログ帳簿と各イベント帳簿は、サービスアカウントが所属する Google グループに**編集者**として共有（読み取り＋書き込み側。§10-16 の手動帳簿運用）
- `events` タブに `tenant_slug=hinogaku` の行を登録（`form-create` 画面が作るが、手編集も可。`event_code` はテナント内一意・`^[a-z][a-z0-9_]{1,31}$`）

### 中継コンテナ（slack2mail の既存 VM 上・独立 compose プロジェクト）

中継は slack2mail とは**別の compose プロジェクト**として VM の `/home/ubuntu/mail-relay-deploy/` で运行的（`docker-compose.yml` + `.env`）。`slack2mail_default` ネットワークに `mail-relay` エイリアスで参加するため、cloudflared トンネルの ingress（`/send` → `http://mail-relay:8080`）は slack2mail 側の変更不要。slack2mail のデプロイ（git pull + compose up）でも mail-relay のデプロイでも互いの compose を壊さない。

```bash
# 自動デプロイ: mail-relay/ への push で CI（.github/workflows/deploy-mail-relay.yml）が
#   ghcr.io/ecr33/hinogakuforms-mail-relay:latest を build&push → VM で pull & up -d する
# 手動更新する場合:
ssh <VM> 'cd /home/ubuntu/mail-relay-deploy && docker compose pull && docker compose up -d'
# 確認: 公開 /send に鍵なし POST → 401 HMAC 検証失敗が返ればトンネル・中継とも正常
```

- 本番のテナント slug は **`hinogaku`**（slack2mail の `tenants` に既存。新設不要）。catalog に書くのは slug だけ（`tenant_id` はランタイム解決）
- URL 例: 記入 `https://<ドメイン>/t/<テナントslug>/f/<event_code>`、編集 `https://<ドメイン>/t/<テナントslug>/build/<event_code>`
- 中継/VM が障害でも「記入は保存済み・確認メール=未送信/失敗」。管理画面の再送（`POST /api/resend-mail`・≤20通/リクエスト）で復旧する

## 4. 既定値（env / コードで変更できる）

| 項目 | 既定値 | 変更場所 |
|---|---|---|
| SMTP 送信上限 | 200 通/時（slack2mail 実績 ≈6通/日に対して数十倍の余裕・design §10-9） | 中継 env `RELAY_MAX_PER_HOUR` |
| 同一宛先の最小間隔 | 60,000 ms（実績に対して余裕あり） | 中継 env `RELAY_SAME_TO_MS` |
| ペイロード上限 | 64 KB | 中継 `lib.mjs` の `PAYLOAD_MAX_BYTES`（コード） |
| 本文・件名の上限 | 40,000 字 / 200 字 | 中継 `lib.mjs`（コード） |
| 冪等 TTL | 24 時間 | 中継 `server.mjs`（コード） |
| 記入のレート制限 | IP 10/min・メール 5/min（**tenant ごと**: `ip\|tenant\|ip` / `email\|tenant\|email`） | `server/api/submit.post.ts`（コード・固定値） |
| nonce 冪等 TTL | 10 分 | `server/api/submit.post.ts`（コード） |
| 設定・カタログ キャッシュ | 60 秒（保存時は即時無効化） | `server/utils/catalog.ts` / `formRead.ts`（コード） |
| 差出人 | フォームごとに `meta.mail_from`（builder の差出人ドロップダウン・未設定なら `mail_account` の既定アカウント）。`MAIL_RELAY_FROM` はテナント単位のフォールバック | design §4 |
| 中継 URL | `MAIL_RELAY_URL=https://<中継 hostname>/send`（登録済み） | wrangler secret |
| HMAC 鍵 | 登録済み・両側一致（本番 `MAIL_RELAY_KEY` = 中継 `RELAY_KEY`・256bit 16進）。ローテーションは下記手順 | wrangler secret / 中継 env |
| 中継ポート | 8080 | 中継 env `RELAY_PORT` |
| IMAP Sent フォルダ | `Sent`（失敗は送信成功を壊さない） | 中継 env `RELAY_IMAP_FOLDER` |
| 「有効」列の語 | `済` | `server/utils/submitRun.ts` の `VALID_FLAG`（hinotike との整合は design §10-4） |
| カタログ帳簿 ID | 登録済み | var `CATALOG_SPREADSHEET_ID` |
| テナント slug | dev は `devpt`（fixture）。本番は `hinogaku` | カタログ帳簿の `tenant_slug` 列 |
| 申込番号 | 接頭辞なしの数値連番（イベント内） | 採番は `append` の応答行番号（design §2・slack2mail の数値ソート要件） |
| Google サービスアカウント | 運用は slack2mail と同じ鍵（dev は env のみで不使用） | 本番 `GOOGLE_SERVICE_ACCOUNT_JSON`（住所一致は design §10-1） |
| 初期シート | 最小限（meta + 5タブのヘッダー） | `shared/seed.ts` の `seedTabRows()` |
| Turnstile | 未設定ならskip | `NUXT_TURNSTILE_SECRET_KEY`（design §10-15） |

### 中継 HMAC 鍵のローテーション（design §10-11）

配布は完了している（Worker secret `MAIL_RELAY_KEY` ↔ 中継 `RELAY_KEY` が一致・256bit 16進）。鍵を替えるときは**両側を連続で**更新する（ずらすと中継が 401 を返し、確認メールは「未送信/失敗」になる — 受付自体は壊れず、管理画面の再送で復旧する）:

1. `openssl rand -hex 32` で新鍵を生成
2. Worker 側: `npx wrangler secret put MAIL_RELAY_KEY`（secret 更新は再デプロイ不要・即反映）
3. 中継側: VM の `/home/ubuntu/mail-relay-deploy/.env` の `RELAY_KEY` を同じ値に書き換え → `docker compose up -d --force-recreate mail-relay`
4. 確認: 実送信1件で受信＋Sent 格納を確認（公開 `/send` に鍵なし POST → 401 ならトンネルは正常）

dev は `.env.development` の固定値でよい（本番鍵と別値にする）。

## 5. 既知の注意

- 列名を変えると既存の回答行とずれる（**追加のみ推奨**）。回答シートのヘッダーは設定保存時に1行目だけ同期される
- URL の tenant とカタログの tenant が不一致 → 404（別テナントのイベントを自分のテナントの URL から開けない）。slug を変えると URL が変わるため追加のみ推奨
- Sheets からの直接編集の反映はキャッシュ（60秒）ぶん遅れる。アプリの保存は即時無効化される
- 削除はソフト削除（カタログ行のみ消える）。帳簿スプレッドシートは Drive に残り、回答データ・QR 受付の元は消えない。復元は Sheets で行を書き戻す（code は再利用可）
- 中継/VM が障害 → 「記入は保存済み・確認メール=未送信/失敗」。再送は `POST /api/resend-mail`（テナント会員・≤20通/リクエスト）
- 追記応答に `updatedRange` が無い場合、行は書き込まれていることがある。再試行すると「フォームコードは既に存在します」(409) になるため、その場合は catalog の `events` タブを確認して進めること
- 公開可否（draft/open/closed）の正は**カタログ行の status**。`meta.status` は保存時に同期されるが、Sheets の `meta` を直接編集してもカタログは変わらない
- fixture（`FIXTURES=1`）は dev 専用。本番の `wrangler.jsonc` / secret に混入させない
