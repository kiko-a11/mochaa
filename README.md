# もちゃー

家庭内向けの会話・遊びアプリ。設計は `docs/`、CLI版PoCは `poc/`、Webは `web/`。2つのnpmプロジェクトは独立している。

## Web

Node.js 22とnpmを使う。下記はリポジトリルートで実行する。

```sh
npm --prefix web ci
npm --prefix web run dev
npm --prefix web run build
npm --prefix web run typecheck
npm --prefix web run lint
npm --prefix web test
npm --prefix web exec -- playwright install chromium
npm --prefix web run test:e2e
```

開発サーバーは既定で http://localhost:3000 。基盤画面、ビルド、ローカルテストには秘密情報が不要。DBを使うときは `web/.env.example` を `web/.env.local` にコピーし、開発用Neonの接続先を設定する。接続先やAPIキーはGitに登録しない。VercelのRoot Directoryは `web`、Framework PresetはNext.jsに設定する。Auth.jsとMotionは依存関係として導入済み。認証ルートとアニメーションは各担当工程で追加する。

## DB

```sh
npm --prefix web run db:generate
npm --prefix web run db:migrate
```

生成にDB接続は不要。適用には検証済みの専用開発用Neonを使う。Drizzle Kitが適用履歴を `mochaa_migrations.__drizzle_migrations` に記録する。接続先の確認、環境変数、再実行と旧スキーマの扱いは [マイグレーション手順](web/scripts/migrations.md) を参照する。

サーバー側はNode.jsランタイムの `withDb` を使う。Neon WebSocket接続は処理単位で開閉し、対話的トランザクションには同じ接続を使う。[DrizzleのNeon接続ガイド](https://orm.drizzle.team/docs/connect-neon)

通常のブラウザーテストはローカルのAuth.jsで認証し、会話などのAPIをモックする。開発用Neonを使う場合は、確認済みの専用DBにマイグレーションを適用し、業務テーブルが空であることを確認する。DB結合テストとブラウザー結合テストは同じDBに対して順番に実行する。

```powershell
$env:RUN_NEON_INTEGRATION = '1'
npm --prefix web test -- src/server/ledger.neon.test.ts
Remove-Item Env:RUN_NEON_INTEGRATION
$env:RUN_BROWSER_NEON_E2E = '1'
npm --prefix web run test:e2e
Remove-Item Env:RUN_BROWSER_NEON_E2E
```

ブラウザー結合でもClaudeはサーバーのモックを使う。

## CLI版PoC

```sh
npm --prefix poc ci
npm --prefix poc test
npm --prefix poc run benchmark -- --dry-run
npm --prefix poc run benchmark:daily -- --dry-run
```

`poc/` 内で従来どおり `npm run chat`、`npm run chat:diff`、`npm run benchmark`、`npm run benchmark:daily` を実行できる。CLIが参照する `.env`、記憶、`results/` は `poc/` を基準とする。ベンチマークの実行条件は [PoC計画](docs/poc-plan.md) を参照する。
