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
npm --prefix web run db:migrate -- <生成済みSQLファイル名>
```

生成にDB接続は不要。適用は `DATABASE_URL`（プロセス環境変数または `web/.env.local`）で指定した開発用DBに対し、出力されたSQLを番号順に1本ずつ実行する。適用済みファイルは運用側で記録する。適用コマンドは1ファイルを単一トランザクションで実行し、製品側にマイグレーション管理テーブルを追加しない。本番への適用はデプロイ工程で別途判断する。

サーバー側はNode.jsランタイムの `withDb` を使う。Neon WebSocket接続は処理単位で開閉し、対話的トランザクションには同じ接続を使う。[DrizzleのNeon接続ガイド](https://orm.drizzle.team/docs/connect-neon)

## CLI版PoC

```sh
npm --prefix poc ci
npm --prefix poc test
npm --prefix poc run benchmark -- --dry-run
npm --prefix poc run benchmark:daily -- --dry-run
```

`poc/` 内で従来どおり `npm run chat`、`npm run chat:diff`、`npm run benchmark`、`npm run benchmark:daily` を実行できる。CLIが参照する `.env`、記憶、`results/` は `poc/` を基準とする。ベンチマークの実行条件は [PoC計画](docs/poc-plan.md) を参照する。
