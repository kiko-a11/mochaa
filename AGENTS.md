# もちゃー

家庭内限定の6歳児向けWebアプリで、もちゃーとの遊びと会話を提供する。会話・記憶・費用・安全性の検証結果はCLI版PoCから引き継ぐ。

- `docs/` は [要件](docs/requirements.md)、[基本設計](docs/design/architecture.md)、[API](docs/design/api-design.md)、[データ](docs/design/data-design.md)、[画面](docs/design/screen-design.md)、[詳細設計](docs/design/detailed-design.md)、[ADR](docs/decisions/ADR-002-privacy-policy.md)、[PoC結果](docs/poc-results.md)、[実装計画](docs/implementation-plan.md) を管理する。
- `poc/` はCLIと検証資産、`web/` は独立したNext.jsプロジェクト。Vercelのルートは `web/`。
- Webの起動・検証はルートから `npm --prefix web run dev`、`build`、`typecheck`、`lint`、`test`、`test:e2e`。DBは `db:generate` と `db:migrate`。詳細は [README](README.md)。
- PoCは `npm --prefix poc run chat`、`chat:diff`、`benchmark`、`benchmark:daily`。ローカルテストは `npm --prefix poc test`。

要件・設計を優先し、合意済み設計を独断で変更しない。PoCの結果を尊重し、実装に委ねられた事項は小規模アプリの範囲で合理的に決める。過剰設計を避け、重大な設計上の問題は報告する。実装と併せて必要なテストを書く。

秘密情報・個人情報・会話本文をログに出さず、秘密情報はGitに登録しない。採用するモデル・送信設定に対する費用予約額の上限保証を確認できるまで、実Claude APIを呼ばない。実装後の安全性受入はリリース条件とする。
