# 機能別の手順

影響する入口を選び、例の入力を今回の条件に合わせる。機能の追加や入口の変更時は同じ PR でこの手順も更新する。

## YAML を読む・版を判定する・参照を解決する

[仕様書の最小構成](../../../../docs/format.md) を基に、公開 API に入力を渡す。Node 24 と依存関係を用意したリポジトリルートで実行する。Vite は待受ポートを開かず、プロジェクトのパス解決を使う。

```bash
node --input-type=module <<'NODE'
import { createServer } from "vite";
const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = path => server.ssrLoadModule("/src/" + path + "/index.ts");
  const { Result } = await load("utils/result");
  const { YamlDocument } = await load("infra/yaml-document");
  const { SchemaVersion } = await load("infra/schema-version");
  const { YamlReference } = await load("infra/yaml-reference");
  const { previewSchemaMigration } = await load("infra/schema-migration");
  function show(input, result) {
    const [label, output] = Result.isOk(result) ? ["OK", result.value] : ["ERR", result.error];
    console.log(JSON.stringify(input), label, JSON.stringify(output));
  }
  for (const text of ["title: 蔵書", "title: 蔵書\ntitle: 貸出"]) {
    show(text, Result.map(YamlDocument.parse(text), doc => doc.value));
  }
  for (const text of ["schemaVersion: 1", "title: 蔵書\nschemaVersion: 2"]) {
    show(text, Result.flatMap(YamlDocument.parse(text), doc => SchemaVersion.fromRoot(doc)));
    show(text, previewSchemaMigration({ "index.yaml": text }));
  }
  for (const value of ["../intro.yaml", "../../intro.yaml"]) {
    const input = { from: "books/index.yaml", key: "src", value };
    show(input, YamlReference.resolve(input));
  }
} finally {
  await server.close();
}
NODE
```

| 入口 | 前者の期待 | 後者の期待 |
| --- | --- | --- |
| YAML 解析 | title が「蔵書」 | 2 行目でキー重複 |
| ルートの版 | current、版 1 | index.yaml の schemaVersion が unsupported、2 行目 |
| 移行プレビュー | 原文は同じで changes は空配列 | unsupported の診断のみ |
| src の解決 | file、パスは intro.yaml | ルートを越えるため拒否 |

終了コードだけで判定しない。参照先の読込や保存までが条件なら、実際にファイルを開き直して内容も確かめる。

## 画面を操作する

`git ls-files 'index.html' 'src/app/*' '*.stories.*'` と `package.json` で対象版の入口を確かめる。入口がない画面は未確認。YAML 処理の成功で操作を確認済みにしない。

- アプリのエントリがあれば `pnpm exec vite` で起動し、実際の URL を Playwright で開く。目次から対象の節を開くなど、利用者の操作で状態を変え、[表示確認規約](../../../../rules/ui-verification.md) に沿って画像を目視する。
- 編集画面は [verify-storybook](../../verify-storybook/SKILL.md) で対象版に存在する story と操作を指定する。サンプルの ID が使えると仮定しない。

## 開発手順・検査を変更する

使い捨ての入力で変更したコマンドや手順を実行し、出力と次に進む先を記録する。例えば検証手順なら、全件一致・証拠の欠落・期待との相違・修正で古くなった証拠を別々に渡し、続行・停止・修正・再実行の判断を確かめる。確認のために実際の投稿や push はしない。
