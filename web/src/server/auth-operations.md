# 認証と日次削除の設定

`AUTH_SECRET` に十分な乱数を使い、子ども・保護者には異なる強いパスワードを設定する。環境変数 `CHILD_PASSWORD_HASH`・`PARENT_PASSWORD_HASH` の値は `scrypt:<hex salt>:<64-byte hex hash>`。旧来のドル区切りも受理するが、Next.jsの `.env.local` ではドル記号が環境変数として展開されるためコロン形式を使う。ローカルの Node.js の `crypto.scrypt` を標準設定で使い、各パスワードに個別のランダムな16バイト以上のsaltを割り当てる。パスワードやハッシュはGitやログに残さない。役割ごとの有効期限は子ども30日・保護者1時間で、セッション参照のたびに延長しない。認証Cookieのセキュリティ属性はAuth.jsの標準設定を使用し、本番はHTTPSを前提とする。

ログイン試行制限にはVercel HobbyのWAFを使う。公開する全環境で `POST /api/auth/callback/credentials` を対象に、IPごとに固定窓600秒で10回までとし、超過時はHTTP 429で拒否する。オーナーはリージョン単位・IP単位のカウンターによる残存リスクを受容した。複数リージョン・複数IPの試行回数を合算する要件は設けず、追加のレートリミット基盤は導入しない。子ども・保護者に異なる十分に強いパスワードを設定し、WAFと併用する。[Vercelの仕様](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)

既知の本番URLでは正規パスの11回目と末尾スラッシュ付きのPOSTがHTTP 429となり、制限中も `GET /login` はHTTP 200だった。追加確認では、パス中の重複スラッシュはHTTP 308で正規パスへ転送された。プロバイダー名の先頭1文字をパーセントエンコードしたリクエストはAuth.jsの設定エラーで終了した。検証中は本番ログインを無効とし、有効な認証情報を使用していない。

本番ログイン有効化の公開経路確認は完了した。VercelのDomains、Deployments、Deployment Protectionで本番・Preview・過去のデプロイの公開URLと例外を棚卸しし、Firewallで公開済みルールが各経路を覆うか確認する。公開された別名や生成URLがある場合は、同じ制限を受けるか、外部アクセスが遮断されることを確認する。共有されたVercel画面では、WAFの条件が正規パスとPOSTの組み合わせで、ホスト名条件が表示されていないことを確認した。Deployments画面にはReadyのProductionデプロイが2件表示されている。Vercel AuthenticationのStandard Protectionが有効で、画面に表示されたmasterブランチURLと新旧2件のデプロイ固有URLは、未認証のログイン画面GET・正規コールバックPOSTの両方でHTTP 302となり、Vercel認証を要求した。Domainsの「+1」で確認した追加ドメイン `mochaa-misato4.vercel.app` も、未認証の画面GET・コールバックPOSTの両方でHTTP 302となり、Vercel認証へ転送された。Deployment Protection Exceptionsには登録がないことを画面で確認した。確認対象の中で外部公開されている本番ドメインでは既存WAFによるHTTP 429を確認済み。以上とオーナーのリスク受容により本番ログインを有効化できると判定した。オーナーが `AUTH_RATE_LIMIT_CONFIGURED=true` を手動設定する。[生成URL](https://vercel.com/docs/deployments/generated-urls) · [Vercel Firewall](https://vercel.com/docs/vercel-firewall)

## 日次削除の本番確認

1. VercelのプロジェクトでRoot Directoryが `web/` であることを確認する。Productionの環境変数 `CRON_SECRET` に、パスワードマネージャー等で生成した32文字以上の英数字を機密値として設定する。本番 `DATABASE_URL` とマイグレーション適用状況も確認する。環境変数を変更した場合は、新しいProductionデプロイがCurrentになってから確認する。
2. Vercelのプロジェクトの「Schedules → Cron Jobs」で `/api/cron/cleanup` が有効であり、`0 18 * * *` が登録されていることを確認する。毎日18時UTC、日本時間では翌日03時台に1回実行される。Hobbyでは分単位の定刻は保証されない。[Cronの利用制限](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
3. 次回の自動実行を待ち、「View Logs」またはRuntime Logsで対象パスと実行時刻を絞り、HTTP 204を確認する。Hobbyのログ保持は1時間のため、実行枠終了直後の日本時間04時頃に確認する。204は両方の削除処理が成功したことを示し、削除対象が0件でも返る。[Cronの管理](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) · [ログ保持期間](https://vercel.com/docs/logs/runtime)
4. HTTP 401の場合はProductionでの `CRON_SECRET` の設定とデプロイを確認する。HTTP 500の場合は `cleanup_histories_failed` または `cleanup_requests_failed` で失敗箇所を確認する。片側の成功は維持される。Vercelによる失敗時の自動リトライはなく、次回の定期実行が残った削除対象を処理する。検証には定期実行を利用し、本番へのデータ投入や手動実行は不要。

Cronは `Authorization: Bearer` ヘッダーで認証する。値が欠落・不一致、または設定値が16文字未満の場合は、削除処理の前にHTTP 401を返す。会話履歴は720時間経過で削除対象となる。費用管理レコードはJSTで前月以前かつ処理終了・費用確定済みの場合のみ削除する。期限切れでも `processing` のままの行や `reserved` の行は保持する。


## 本番でのClaudeモード切り替え

1. 安全性の最終受入と、本番Neonのマイグレーション適用状況を確認する。
2. VercelのプロジェクトのEnvironment Variablesで、Productionにサーバー専用の `ANTHROPIC_API_KEY` を機密値として設定する。`MONTHLY_API_BUDGET_USD=3.00`、`API_RESERVATION_USD=0.21536` を確認し、`CLAUDE_MODE=live` を設定する。
3. IM-05の切り替え実装を含むProductionデプロイを反映する。設定変更は新しいデプロイに適用される。[Vercelの環境変数管理](https://vercel.com/docs/environment-variables/managing-environment-variables)
4. モックに戻す場合は `CLAUDE_MODE=mock` を設定し、Productionへ再デプロイする。変数が未設定の場合もモックとなる。空文字を含む不正値や、liveでキーが空・未設定の場合は、クライアントにHTTP 500を返す。サーバーログにはイベント `claude_configuration_error` とリクエストIDを記録する。

Liveはローカル実接続確認で使ったClaudeクライアントを呼び出す。Claude Haiku 4.5、最大出力3,072トークン、Structured Outputs、追加課金機能なし、自動リトライなしの設定を維持する。処理権と費用予約が成立してから送信し、既存の安全検査、記憶差分検証、履歴保存、費用精算を通す。
