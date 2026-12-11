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


## 本番用 Neon のマイグレーション

オーナー承認済みのリリース担当者がローカルの対話端末で実行する。実行前に対象コミットのSQLをレビューし、Neon Consoleで本番ブランチ・DB・リストア手段を確認する。複数端末で同時に適用しない。必要に応じて `npm --prefix web ci` で依存関係を入れる。

| ローカル環境変数 | 設定 |
| --- | --- |
| `PROD_DATABASE_URL` | Neon Consoleの本番ブランチのConnectで取得した、DDL権限を持つロールの直接接続文字列。プール接続は使用せず、TLS設定は維持する |
| `DEV_DATABASE_URL` | 比較用。Neon Consoleで確認済みの開発ブランチの接続文字列。開発DBへの接続は行わない |
| `PROD_DATABASE_EXPECTED_HOST` | Neon Consoleで独立して確認した本番の直接接続ホスト名 |
| `PROD_DATABASE_EXPECTED_NAME` | Neon Consoleで独立して確認した本番DB名 |

本番コマンドは端末のプロセス環境変数を使う。`.env.local` は読み込まず、アプリの `DATABASE_URL` も適用先には使わない。開発と本番が同一Neonエンドポイントなら、プール有無やDB名が違っても拒否する。これらは本番作業用のローカル設定で、Vercelの環境変数への登録は不要。

PowerShellで入力を表示せずに設定する例。URLはNeon Consoleから取得し、コマンド行に直接書かない。

```powershell
$env:PROD_DATABASE_URL = [Net.NetworkCredential]::new('', (Read-Host 'Production Neon URL' -AsSecureString)).Password
$env:DEV_DATABASE_URL = [Net.NetworkCredential]::new('', (Read-Host 'Development Neon URL' -AsSecureString)).Password
$env:PROD_DATABASE_EXPECTED_HOST = Read-Host 'Verified production hostname'
$env:PROD_DATABASE_EXPECTED_NAME = Read-Host 'Verified production database name'
```

リポジトリルートから、以下を**1つずつ**実行する。各コマンドの成功を確認してから次へ進む。

```powershell
npm --prefix web run db:prod:check
npm --prefix web run db:prod:migrate
npm --prefix web run db:prod:check
```

1. 最初の `check` は読み取り専用。表示されたホスト・DB名をConsoleで照合し、適用済み件数を確認する。履歴の不一致や旧手動適用のスキーマがあれば止める。
2. オーナーの明示承認後、`migrate` の対話プロンプトで `APPLY PRODUCTION` と入力する。未適用分がある場合にだけ Drizzle Kit が適用する。CI・Vercelからは実行できない。
3. 適用直後と最後の `check` で、業務2テーブルと定義済みの主キー・CHECK制約、`mochaa_migrations.__drizzle_migrations` の件数・ハッシュ・順序を確認する。適用済み件数が全件に達していれば、同じコマンドを実行しても再適用しない。

失敗時は自動で続行しない。読み取り専用の `check` で状態を確認し、原因を調査してから再実行する。作業後は端末を閉じるか、`Remove-Item Env:PROD_DATABASE_URL, Env:DEV_DATABASE_URL, Env:PROD_DATABASE_EXPECTED_HOST, Env:PROD_DATABASE_EXPECTED_NAME` でプロセス環境から解除する。
