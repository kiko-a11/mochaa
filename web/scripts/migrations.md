# 開発用 Neon のマイグレーション

`npm --prefix web run db:generate` でSQLを生成し、レビュー後に `npm --prefix web run db:migrate` で未適用分を順序どおり適用する。適用は Drizzle Kit が行い、適用履歴は `mochaa_migrations.__drizzle_migrations` に記録する。会話・費用の業務テーブルは引き続き `public` の2つ。適用先は `DATABASE_URL` から取得しない。

実行前に Neon の管理画面で専用の開発ブランチ・データベースを確認し、その接続情報と独立に照合した識別子をローカル環境変数または `web/.env.local` に設定する。

| 環境変数 | 用途 |
| --- | --- |
| `DEV_DATABASE_URL` | 開発用 Neon PostgreSQL の TLS 接続情報。マイグレーションには直接接続先を推奨 |
| `DEV_DATABASE_EXPECTED_HOST` | 管理画面で確認済みの開発エンドポイントの完全なホスト名 |
| `DEV_DATABASE_EXPECTED_NAME` | 管理画面で確認済みの開発DB名 |
| `DEV_DATABASE_CONFIRM` | 確認後に `development` を設定 |
| `PROD_DATABASE_URL` | 設定されていれば本番エンドポイントとDB名の一致を追加で拒否 |

未設定・不一致や、本番設定・Vercel環境からの適用は拒否する。データベースの実名も読み取りで照合する。`DATABASE_URL` はアプリおよび通常の起動用として別に設定する。開発URLを本番のデータベースに設定しない。

旧スクリプトで業務テーブルを作成したDBは適用履歴が存在しないため、自動移行を拒否する。既存のデータを保全し、新しい空の開発DBで移行を試す。既存DBの採用が必要なら、適用済みSQL・スキーマ・データを確認してから、明示的なベースライン化手順を別途レビューする。テーブルや履歴を自動削除したり、適用済みとして自動登録したりしない。

開発DBで初回適用後に同じコマンドを再実行する。2回目が成功し、`mochaa_migrations.__drizzle_migrations` のレコード数と業務テーブルが変わらないことを照合する。データが空のままの専用DBで、オプトイン検証 `RUN_NEON_INTEGRATION=1 npm --prefix web test -- src/server/ledger.neon.test.ts` を実行できる。PowerShellでは同じ値を `$env:RUN_NEON_INTEGRATION = '1'` で設定してからコマンドを実行する。DBには合成データだけを作成し、検証の前提を満たさない場合は書き込まない。
