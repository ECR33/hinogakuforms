# メール中継（hinogakuforms mail-relay）

slack2mail の既存 VM に1コンテナ追加する。Workers は SMTP を直接叩かない（VM の SMTP 設定・IMAP Sent 運用を流用）。

## 動作
- `POST /send` — JSON ペイロード `{to, subject, body, html?, from, tenant, id, qr?}` + ヘッダー `x-relay-signature`（HMAC-SHA256 of raw body, key=`RELAY_KEY`）
- HMAC検証失敗 401 / ペイロード不正 400 / 通・時上限・同一宛先レート 429 / 冪等 id 再送ならcached:true
- SMTP/IMAP 設定は slack2mail と同じ Supabase テーブルから: `tenants(slug→id)` → `mail_account(from addr or default)` → `mail_server(available)`
- QR: ペイロード `qr` 文字列（`tenant|code|番号`）から PNG を生成し `cid:qr` 添付（HTML の `<img src="cid:qr">`）
- 直列化（1件ずつ）、IMAP Sent 書込み（失敗は SMTP 成功を壊さない）

## env
| 変数 | 意味 | 既定 |
|---|---|---|
| RELAY_KEY | HMAC 鍵（Workers の secret `MAIL_RELAY_KEY` と同一。ローテーションは両側同時 — §10-11） | 必須 |
| RELAY_ALLOWED_FROM | 差出人許可リスト（カンマ区切り。テナントごとに差出人が違う場合複数 — §10-10） | 空=全て許可 |
| NUXT_SUPABASE_PROJECT_URL / NUXT_SUPABASE_SERVICE_ROLE | slack2mail の .env と同じ値 | 必須 |
| RELAY_MAX_PER_HOUR | 通/時上限 | 200（§10-9 仮置き。実測して更正） |
| RELAY_SAME_TO_MS | 同一宛先最小間隔 | 60000 |
| RELAY_IMAP_FOLDER | Sent フォルダ名 | Sent |
| RELAY_PORT | listen | 8080 |

## compose 追加（slack2mail の docker-compose.yml に）
```yaml
  mail-relay:
    image: hinogakuforms-mail-relay   # build: ./mail-relay または ghcr 化
    restart: unless-stopped
    env_file: [.env]
    environment:
      - RELAY_KEY=...
      - RELAY_ALLOWED_FROM=...
    expose: ["8080"]
```
cloudflared トンネルに hostname を1追加し `/send` → mail-relay:8080（hostname はデプロイ環境で決める）。

## Workers 側
- secret: `MAIL_RELAY_URL=https://<hostname>/send`, `MAIL_RELAY_KEY=<同一鍵>`
- `server/utils/mailRelay.ts` が HMAC 署名して POST（env 無しなら`確認メール=未送信` で続行）
