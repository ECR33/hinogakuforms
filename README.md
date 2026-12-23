# hinogakuforms

受付・申込みフォーム（Nuxt 4 + Cloudflare Workers）。データストアは Google Sheets、テナント/メール設定は Supabase、確認メールは slack2mail VM 上の薄い中継コンテナ（`mail-relay/`）経由で送信する。詳細な設計は `docs/design.md`、運用手順は `docs/runbook.md`。

## セットアップ

リポジトリをコピーしたら、環境固有のファイルはテンプレートからコピーする（`.gitignore` 済み・実値はコミットしない）:

```sh
cp .env.development.example .env.development
cp wrangler.jsonc.example wrangler.jsonc
```

`.env.development` には Supabase / Google サービスアカウント / 中継 URL・鍵などの実値、`wrangler.jsonc` には Workers のバインディングと公開先を記入する（両ファイルの各行にコメントつき）。

## 開発・テスト

```sh
npm install
npm run dev        # 開発サーバ（.env.development を読む）
npm test           # shared/server のテスト（node --import tsx --test test/*.test.ts）
npm --prefix mail-relay test   # 中継コンテナのテスト
npm run typecheck  # tsc --noEmit
npm run typecheck:app          # nuxt typecheck（app 含む）
```

## デプロイ

```sh
npm run deploy:cf  # nuxt build && wrangler deploy（Workers 側）
```

中継コンテナ（`mail-relay/`）は slack2mail と同じ VM の docker-compose で動かす。ビルド・起動・鍵ローテーションの手順は `docs/runbook.md` §4 を参照。

## 公開時の注意

- `.env.development` / `wrangler.jsonc`（実値）と `scripts/service-account.json`（SA 鍵）は公開リポジトリに含めない。
- ドキュメント内の固有 ID・ホスト名はすべて `<…>` プレースホルダ表記にしている。実値を書き戻さないこと。