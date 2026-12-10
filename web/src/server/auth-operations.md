# 認証と日次削除の設定

`AUTH_SECRET` に十分な乱数を使い、子ども・保護者には異なる強いパスワードを設定する。環境変数 `CHILD_PASSWORD_HASH`・`PARENT_PASSWORD_HASH` の値は `scrypt:<hex salt>:<64-byte hex hash>`。旧来のドル区切りも受理するが、Next.jsの `.env.local` ではドル記号が環境変数として展開されるためコロン形式を使う。ローカルの Node.js の `crypto.scrypt` を標準設定で使い、各パスワードに個別のランダムな16バイト以上のsaltを割り当てる。パスワードやハッシュはGitやログに残さない。役割ごとの有効期限は子ども30日・保護者1時間で、セッション参照のたびに延長しない。認証Cookieのセキュリティ属性はAuth.jsの標準設定を使用し、本番はHTTPSを前提とする。

実行インスタンス全体でのログイン試行制限にはVercel HobbyのWAFレート制限を使う。公開する全環境で `POST /api/auth/callback/credentials` を対象に、IPごとに10分で10回を上限とし、超過時に拒否するルールをプロジェクトに構成する。デプロイURL・カスタムドメインを含む全公開経路で、正規パスと末尾スラッシュ等の受理される表記がすべて制限され、別インスタンスでも適用されることを確認してから、本番の `AUTH_RATE_LIMIT_CONFIGURED=true` を設定する。Hobbyではレート制限ルールは1件でカウンターはリージョンごと。全リージョン通算を求める場合は、上限の一貫性を検証できる方式を設計判断に戻し、確認できるまで本番ログインを有効化しない。デプロイでのルール適用と実インフラ上での確認はIM-04以降に行う。[Vercelの仕様](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)

日次削除エンドポイント `GET /api/cron/cleanup` は `CRON_SECRET` で保護する。VercelのCronから呼び出す前に十分な乱数を設定する。欠落時は実行されない。
