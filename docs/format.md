# 仕様書の構成とYAMLの記述規則

**v0.1 案**　この文書は、別のツールで作った仕様一式も同じ意味で読めるように、ファイル同士の契約を定める。例の `books` や `loans` は任意のフォルダ名。ルートの `index.yaml` を入口とする。

## 1. どこで分けるか

ある項目が変わったとき、一緒に直すべきものが一つの定義になる。表示場所は複数あってよい。例えば、商品削除を禁止する条件は操作の所有者が管理し、履歴・同期・データモデルの各節が参照する。機能とDBで別々に同じ判定文を持たせない。

| 判断すること | 記述する場所 | 別の場所からの利用 |
| --- | --- | --- |
| どの順で説明するか | 親の `books`、`sections`、`sheets` | 目次、前後移動、章の通読 |
| 何を説明するか | 節の `blocks` | 関連節から `links.sheets` で移動 |
| 誰が何を書き換えるか | `domainFlow.commands[].writes` など | モデル側から逆引きして表示 |
| 操作の実行条件 | `condition` と `guards[].rule` | `command.ref`、`constraints.entity` |
| 複数の機能に共通する状態 | 共通YAMLの `states` と `transitions` | `state-machine.src`、`wireframe.stateSrc` |
| 期限のしきい値 | 共通YAMLの `warningDays` | `decision-table.src`、`wireframe.expirySrc` |

同じ文章が偶然二つの場所にあるだけなら共通化しない。同じ名前の項目でも、独立して変更できる場合は別のIDを持たせる。

## 2. 最小構成を作る

次の4ファイルを同じルートに置くと、一冊・一章・一節の仕様書になる。各コード欄の上に保存先を示す。

### `index.yaml`

```yaml
schemaVersion: 1
title: 図書貸出システム
initial: copy-model
books:
  - title: 貸出仕様書
    src: books/library.yaml
```

### `books/library.yaml`

```yaml
id: library
title: 貸出仕様書
sections:
  - title: 貸出管理
    icon: book
    src: ../loans/index.yaml
```

### `loans/index.yaml`

```yaml
title: 貸出管理
sheets:
  - title: 蔵書
    src: copy.yaml
```

### `loans/copy.yaml`

```yaml
id: copy-model
title: 蔵書
description: 一冊ずつ貸し出しを管理する。
blocks:
  - type: entity-definition
    entity: Copy
    columns: [属性, 型, 必須, 意味]
    rows:
      - [barcode, String, はい, 一冊ごとの管理番号]
      - [loaned, Boolean, はい, 貸出中かどうか]
  - type: dependency-graph
    entity: Copy
    view: crud
domainFlow:
  entities:
    - id: Copy
      kind: db-entity
      label: 蔵書
```

この時点では書き込みも参照も0本で正しい。次に「貸し出し」「貸出中一覧」を追加する。新しい節で `Copy` を参照すると、蔵書の図に関係が追加される。

### 三節に拡張する

入口と仕様書はそのまま使う。目次と蔵書の節を次の内容で更新し、貸し出しと一覧の節を追加する。完成時には蔵書の図に UPDATE・GUARD・READ が各1本表示される。

#### `loans/checkout.yaml`

```yaml
id: checkout
title: 貸し出し
description: 利用者へ一冊を貸し出す。
blocks:
  - type: command
    ref: loan-copy
  - type: event-flow
  - type: scenarios
    cases:
      - title: 二重貸し出しを防ぐ
        given: 管理番号 A101 は貸出中
        when: 同じ管理番号を再度読み取る
        then: 貸し出しを拒否し、元の記録を残す
domainFlow:
  commands:
    - id: loan-copy
      label: 本を貸し出す
      guards:
        - entity: Copy
          rule: 貸出中の本は再度貸し出せない。
      writes:
        - entity: Copy
          op: update
      emits: [copy-loaned]
  events:
    - id: copy-loaned
      label: 本が貸し出された
```

#### `loans/copy.yaml`

```yaml
id: copy-model
title: 蔵書
description: 一冊ずつ貸し出しを管理する。
blocks:
  - type: entity-definition
    entity: Copy
    columns: [属性, 型, 必須, 意味]
    rows:
      - [barcode, String, はい, 一冊ごとの管理番号]
      - [loaned, Boolean, はい, 貸出中かどうか]
  - type: dependency-graph
    entity: Copy
    view: crud
  - type: constraints
    entity: Copy
  - type: links
    sheets: [checkout, on-loan]
domainFlow:
  entities:
    - id: Copy
      kind: db-entity
      label: 蔵書
      summary: 同じ書名の本を個別の管理番号で区別する。
      storage: Library
```

#### `loans/index.yaml`

```yaml
title: 貸出管理
sheets:
  - title: 蔵書
    src: copy.yaml
  - title: 貸し出し
    src: checkout.yaml
  - title: 貸出中一覧
    src: list.yaml
```

#### `loans/list.yaml`

```yaml
id: on-loan
title: 貸出中一覧
description: 貸出中の本を管理番号順に表示する。
blocks:
  - type: markdown
    content: 貸し出しが確定したとき、対象の管理番号を一覧に追加する。
  - type: links
    sheets: [copy-model, checkout]
domainFlow:
  views:
    - id: loans-list
      label: 貸出中一覧
      reads: [Copy]
      subscribes: [copy-loaned]
```

## 3. 名前、参照、変更

- UTF-8のYAMLを使う。マッピングのキーは重複させない。配列の順序に意味がある。1ファイルにつき1文書とする。
- 節のIDはプロジェクト内で一意。業務要素のIDも種類をまたいで一意。節IDと業務要素IDは異なる名前空間とし、大文字小文字を区別する。節の `source` は参考資料名であり、参照の展開や外部取得には使用しない。
- `src`、`stateSrc`、`expirySrc` は記述元ファイルからの相対パスとして扱う。正規化後にルートを越えるパス、絶対パス、URLを拒否する。パスを変える場合、参照元と移動先の両方を検査する。
- `initial` は節ID。省略時は目次の先頭の有効な節を開く。指定先が消えた場合は診断を出して先頭へ退避する。
- 表示名は定義元の `title` を優先する。目次側の名称が異なるときは警告を表示する。作成ツールで改名するときは目次の名称も同時に更新する。
- 同じ節の重複配置を避け、別章からは `links` で参照する。共通本文は `reference` で展開する。読み込みの循環、関連リンクの往復、業務イベントの循環は区別する。
- ID変更は文字列の一括置換で行わない。型付き参照だけを更新し、変更ファイル一覧と未解決の参照を保存前に示す。説明文中の旧名は検索候補として提示する。

### 保存形式の版と互換性

`schemaVersion` は仕様書一式の保存形式を示す正整数で、フォルダとZIPに共通する。新規作成時はルートの `index.yaml` にだけ現行の `schemaVersion: 1` を書く。`loans/index.yaml` などの子ファイルには書かない。YAMLの文法の版、アプリのリリース番号、この文書の改訂番号とは独立に管理する。既存の読み方で意味を保てなくなる変更（例えば `initial` を節IDからファイルパスに変える場合）で版を進める。

**版が未指定の既存データ**は、ルートに `schemaVersion` キーがなく、次の条件をすべて満たす場合に限りv1と認識する。

- ルートはマッピングで、`title` は空でない文字列、`books` は空でない配列。
- `books` の各要素はマッピングで、空でない文字列の `title` と、ルート内を指す相対パスの `src` を持つ。

`initial` は省略できる。参照先の存在や初期節の解決は版の判定後に検査する。明示された値が不正なときは未指定扱いにしない。

| 入力 | 読込・編集 | 移行 | 原本の上書き |
| --- | --- | --- | --- |
| 現行版（図書貸出例の `schemaVersion: 1`） | v1として可 | 不要 | 通常の保存条件で可 |
| 既知の旧版（将来v2が現行になり、v1からの変換に対応した場合のv1） | 移行用に読み、成功後に編集可 | 一式を一段ずつ変換 | 全段階の検証と差分の明示承認後のみ可 |
| 未指定で上の条件に合う（図書貸出例から版の行だけを除く） | 入力版をv1と判定し、明示されたv1と同じ条件で扱う | v1が現行なら不要。旧版なら移行が必要 | v1が現行なら通常の保存条件、旧版なら移行の検証と差分の明示承認後のみ可 |
| 未指定で判別不能（章の `sheets` だけ、または `books: []`） | 不可 | 不可 | 不可 |
| 不正な版（`null`、`"1"`、`0`、`-1`、`1.5`） | 不可 | 不可 | 不可 |
| 未対応の将来版（現行v1に対する `schemaVersion: 2`） | 不可 | 不可 | 不可 |

どの入力も開くだけで原本を変更しない。通常の保存条件と移行手順は[保存前の状態](authoring.md#保存前の状態)を参照。

## 4. 本文のブロック

初版で扱う調味料サンプルのブロックは以下の21種類。型ごとに必要なキーを検査する。空の一覧と不正な参照を区別する。

| `type` | 入力 | 表示・判定 |
| --- | --- | --- |
| `heading` | `title` | 節内見出し |
| `markdown` | `content` | 強調、インラインコード、リンクのラベル。HTMLは実行しない |
| `list` | `items`、任意の `ordered` | 順序付き、または箇条書き |
| `table` | `columns`、`rows` | 列数と各行のセル数を一致させる |
| `flow` | `steps` | 順番に並ぶ処理 |
| `routes` | `start`、`routes` | 共通の起点から各経路を表示 |
| `sequence` | `actors`、`messages`、`title` | 各行は送信元、送信先、内容の3要素。両端は異なる参加者 |
| `reference` | `src` | 共通本文を展開。参照行と原文の行を両方保持 |
| `links` | `sheets` | 節IDの一覧。クリックして移動 |
| `entity-definition` | `entity`、`columns`、`rows` | カラム表。先頭列から属性名を決める |
| `er-diagram` | `entity` | 関係の両端と多重度。逆方向からも参照可能 |
| `dependency-graph` | `entity`、`view: crud` | 書き込み、参照、制約をモデル別に集計 |
| `constraints` | `entity` | 対象を検査する制約と対象に書く操作の制約。接続IDで重複排除 |
| `command` | `ref`、任意の `guardsOnly` | 操作の説明・条件・制約。制約のみの指定で制約0件なら診断 |
| `event-flow` | 所属する節 | 節内で発行したイベントと受信側の操作・ルール・画面 |
| `state-machine` | `src` | 遷移図、表、制約、試行 |
| `transition-summary` | `src` | 同じ定義から遷移元・先・条件を表に展開 |
| `decision-table` | `src` | 条件の区間、表示ラベル、試行前後の差 |
| `wireframe` | `screens`、`stateSrc`、`expirySrc` | 各画面の名前・振る舞い・試行時の表示例 |
| `history` | `src` | 調味料の例で、終了状態にある個体を表示 |
| `scenarios` | `cases` | 各ケースは `title`、`given`、`when`、`then` を持つ |

`history` と在庫2本の画面例、期限専用の判定・日付入力はサンプル用の拡張とする。標準部分はその拡張がなくても読み込める。対応しない表示は出典を維持し、説明と診断を示す。

## 5. 業務の定義

`domainFlow` は節内でその節が所有する要素を宣言する。どの節のIDも参照できるよう、全要素を登録した後で関係を解決する。

| 配列 | 固有の属性 | 参照先 |
| --- | --- | --- |
| `entities` | `kind`、`storage`、`relations` | 関係の `target` はモデル。`cardinality` は元と先の順 |
| `commands` | `actor`、`condition`、`summary`、`reads`、`guards`、`writes`、`emits`、`subscribes` | データまたはイベント |
| `events` | `label`、`summary` | 発行元と受信先を逆引きする |
| `policies` | `subscribes`、`reads`、`guards`、`writes`、`informsViews` | イベント、モデル、画面 |
| `views` | `reads`、`subscribes` | モデル、イベント |

各要素は `id` と `label` を持つ。モデルの種別は `db-entity`、`legacy-db`、`external-store`。`writes` の各要素は `entity` と `op` を持ち、`op` は `create`、`update`、`delete`、`upsert` のいずれかとする。`guards` の各要素は `entity` と空でない `rule` を持つ。`reads`、`emits`、`subscribes`、`informsViews` の値はIDの配列とする。

## 6. 診断と出典

エラー1件に、コード、重大度、相対パス、1始まりの行、対象キー、理由、修正の手がかりを付ける。読込前にファイル自体が存在しないときは参照した行を示す。重複IDなら両方の宣言行を示す。版の判別不能・不正・未対応は区別し、ルートの `index.yaml` と `schemaVersion` を示す。キーがあれば宣言行を示し、なければ行番号を省く。

| 条件 | 扱い | 対処 |
| --- | --- | --- |
| 参照ファイルがない、構文エラー、ルート外参照 | エラー | 参照元と修正箇所を表示 |
| IDの重複、未定義、種類違い | エラー | 結合しない。対応する種類の候補を表示 |
| `reference` が自分に戻る | エラー | 展開を止めて経路を表示 |
| 登録済みイベントが循環 | 許可 | 探索済みIDで停止 |
| 未知のブロック・操作、列数不一致、未定義の参加者 | エラー | 当該ブロックに理由を表示 |
| 入口から到達できないファイル | 警告 | 削除せず一覧に表示 |

未知のフィールドは作成ツールによる再保存で失わない。内容を解釈できないブロックは、元の内容を保持した下書きとして保存できる。エラーを含む配布用HTMLは生成しない。
