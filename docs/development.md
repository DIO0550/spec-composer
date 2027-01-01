# 開発と検証

## 最初に行うこと

Node.js 24 と pnpm 10.33.0、Git、Bash、Python 3、jq、GitHub CLI を使用する。Dev Container には Chromium と日本語フォントも入る。コンテナ起動時に外部の個人スクリプトを実行したり、ホストの認証情報をマウントしたりしない。

```bash
pnpm install --frozen-lockfile
git config --get core.hooksPath
pnpm check:spec
pnpm check
```

インストール時にローカルの Git フックを `harness/githooks` に設定する。既存フックがある場合は先に設定を確認する。`pnpm check` は pre-push と同じ検査一式で、最終行に成功・失敗・スキップの件数を出す。仕様を直したときは `check:spec` で相対リンク、YAML の構文、貸出例の目次から各節への参照を検証する。

## 変更を進める

1. [Issue テンプレート](../.github/ISSUE_TEMPLATE)から作業の種類を選ぶ。実装タスクには `flow:feature`、`flow:bugfix`、`flow:refactor`、`flow:perf`、`flow:investigation` のいずれかを付ける。未登録のラベルは初回の Issue labels ワークフローで追加する。分割用の親には `epic` を使う。
2. [実装フロー](../.claude/skills/implementation-flow/SKILL.md)に沿って既存ブランチ・PR と仕様の該当箇所を探す。計画と却下した案の理由を Issue に残す。仕様の正本は [SPEC.md](../SPEC.md) とそこから参照する文書。
3. [規約](../AGENTS.md)を確認し、変更対象に応じたレビューと検証を行う。1 Issue を 1 PR で閉じ、本文に `Closes #番号` を書く。マージ後は [振り返り](../harness/records/README.md) を追加する。
4. [CI](../.github/workflows/frontend.yml) は main への push と PR で動作する。PR では閉じる Issue と重複も調べる。Actions のジョブを必須にするには GitHub のルールセットに登録する。

## アプリ本体を追加するとき

現在は仕様と開発用の基盤を管理している。React と Vite は検証用の構成。実行形式と配布方法は未決定。最初の画面と一緒に起動用エントリと dev・build コマンドを追加する。UI の状態ごとに story を用意し、`pnpm storybook` で表示を確認する。Cucumber のシナリオは英語で書く。最初の feature ファイルを追加するとブラウザ E2E が CI で動く。

## 外部への公開と自動マージ

GitHub Pages の配信元は `gh-pages` ブランチのルートに設定する。解説・Storybook・画像比較の公開にリポジトリ変数は不要。ブランチへの配置とサイトでの配信は別なので、設定後に公開 URL でも確認する。

- 同じリポジトリの通常 PR では、変更の地図とページの枠を配置してから、解説の URL を専用の固定コメントで案内する。Storybook のプレビューと画像比較は独立して動く。フォークと Dependabot の PR からは公開しない。
- [解説の作成手順](../.claude/skills/pr-explain/SKILL.md)に従って解説文を追加する。記録専用 PR は地図を残し、解説の案内・プレビュー・画像比較を省く。PR を閉じた後も解説ページは残る。
- `main` への push で Storybook と画像比較の基準を配置する。解説の一覧は `main` への push 時と、同じリポジトリで `PR Explain` が完了したときに作り直す。失敗・キャンセル時も更新し、スキップ時は更新しない。

**公開前の確認**　参考にした人物やリポジトリを特定できる記述がないか、PR 作成・追加 push の前に PR の題、ブランチ名、コミットの件名と本文、差分を確認する。解説の配置前には図やコード抜粋を含めて確認する。対象 PR へのリンク、Git の作者情報や署名、リポジトリ内のライセンスや移植元の表記はそのまま残す。

記録専用 PR の自動マージは `ENABLE_RECORD_AUTO_MERGE` が文字列 `true` の場合だけ実行する。有効にする前に `main` の必須チェックを設定し、GitHub で自動マージを許可する。

## 移植元

[design-composer の e3b202f](https://github.com/DIO0550/design-composer/tree/e3b202fc7e536dfad674036ede5303482d17d0d8) の規約、検査、開発設定、共通型とテストを基にした。[移植部分のライセンス](../LICENSE-design-composer)を同梱する。移植元の解説に残る過去の Issue・PR 番号は移植元を指す。記録・判例・実験結果はこのプロジェクトのものだけを蓄積する。
