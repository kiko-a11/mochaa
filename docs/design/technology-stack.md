# もちゃーWeb 基本設計・技術選定

家庭内限定の小規模アプリとして、開発と運用の単純さを優先する。Next.jsで画面とサーバー処理をまとめ、インフラは無料枠を利用する。月間総運用費用500円以内を運用目標とし、システムの月間API利用上限は3.00米ドルとする。為替変動・料金改定には開発者が対応する。[アーキテクチャ](architecture.md)

## 採用技術

| 領域 | 選定 | 用途・選定理由 |
| --- | --- | --- |
| Webフレームワーク | Next.js App Router | ゲーム、会話、保護者画面とサーバー側処理を同じアプリで管理する。[Next.js App Router](https://nextjs.org/docs/app) |
| 言語 | TypeScript | 画面、サーバー、差分データを同じ言語で扱う。外部入力とAI応答はサーバーで実行時に検証する。 |
| サーバーAPI | Route Handlers | アプリ内で認証済みのチャット・履歴等を処理し、認可とデータ検証を行う。[Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers) |
| ホスティング | Vercel Hobby | 家族内の個人・非商用利用を前提に、Next.jsの画面とサーバー処理を無料枠で運用する。[Vercel Hobby](https://vercel.com/docs/plans/hobby) |
| データベース | Neon Free（PostgreSQL） | 保護者向け会話履歴と月間API費用を管理する。無料枠のストレージ、コンピュート、転送量を運用時に確認する。[Neon料金表](https://neon.com/pricing) |
| ORM | Drizzle ORM | サーバー側の型付きPostgreSQLアクセスとスキーマ管理に使う。Neon接続に対応しており、採用するドライバーとマイグレーション運用は未決定。[DrizzleのNeon接続ガイド](https://orm.drizzle.team/docs/connect-neon) |
| 認証 | NextAuth.js（Credentials Provider） | 子ども用・保護者用の認証をサーバーで行う。認証情報の検証と権限の割り当てはアプリ側で設計する。[Auth.js Credentials](https://authjs.dev/getting-started/authentication/credentials) |
| AIモデル | Claude Haiku 4.5 | CLI PoCで採用したモデルと最適化後のプロンプトを使う。サーバーから1往復1回の呼び出しで返答と記憶差分を取得する。[PoC結果](../poc-results.md#cli版pocの最終判定) |
| AI出力 | Structured Outputs | JSON Schemaで返答と記憶差分の構造を定義する。プライバシー・安全性・差分適用の可否は別途サーバーで検証する。[Anthropic Structured Outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) |
| 長期記憶 | `localStorage` と差分更新 | 許可された記憶だけを端末側に保持し、検証済みの追加・訂正・削除を適用する。サーバー側DBには永続化しない。[MDN localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage) |
| アニメーション | Motion（React） | 個体の移動・伸縮・ジャンプ、触れ合い反応などの描画に使う。振る舞いのルールや演出の詳細は別途設計する。[Motion for React](https://motion.dev/docs/react) |

## 無料枠と実装前の確認

- **Vercel・Neon**。デプロイ時点の無料枠と利用条件を再確認する。Webの応答時間にはサーバー起動とDB接続が含まれる。履歴の自動削除に使う実行手段は未決定で、定期実行を採る場合はHobbyのスケジュールと実行制約を照合する。[Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Vercel Cronの制約](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) · [Neon料金表](https://neon.com/pricing)
- **月額費用**。CLIの最終試行では推定API費用が31日・930往復で347.969円だった。残額152.031円はインフラその他の費用を含めるための枠であり、無料枠での稼働と総運用費用はWeb構成で確認する。[PoC結果](../poc-results.md#cli版pocの最終判定)
- **認証**。Credentials Provider単体で認証データがDBに保存される前提は置かない。パッケージの採用バージョン、認証情報の保管先、セッション方式・期限、失効・試行制限を詳細設計で決める。ログイン状態の保持と、子ども権限で保護者向け履歴を取得できないことを検証する。[Auth.js Credentials](https://authjs.dev/getting-started/authentication/credentials)
- **AI・安全性**。構造化出力を受け取っても、入力・返答・記憶差分はサーバー側で検証する。未成年者向けAPI利用条件と安全性の事前確認はオーナー確認済み。実装後の安全性受入テストと最終受入判定はリリース条件として維持する。[要求・要件](../requirements.md#api利用条件安全性プライバシー)

ライブラリの具体的なバージョン、Node.js実行環境、ドライバー、DBスキーマ、開発・本番環境の分け方は未決定。CLI版PoCと既存ベンチマークは、Web実装の挙動・性能・費用を比較する検証資産として維持する。
