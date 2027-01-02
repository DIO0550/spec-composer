import {
  type Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  type Node,
  type Pair,
  type ParsedNode,
  parseAllDocuments,
  type Schema,
  visit,
} from "yaml";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** 読み込めなかった YAML の行と原因。 */
type YamlDiagnostic = Readonly<{
  line: number;
  message: string;
}>;

/** ルートのマッピングと、他の値に作用せず置換できる直接のスカラーの原文範囲。 */
type RootMapping = Readonly<{
  start: number;
  flow: boolean;
  scalars: readonly Readonly<{ key: string; start: number; end: number }>[];
}>;

/** YAML 1 文書の原文、解析値、キーの宣言行と指定位置の整数判定。 */
export type YamlDocument = Readonly<{
  source: string;
  value: unknown;
  /** ルートがアンカーのないマッピングなら原文の編集位置を返す。 */
  rootMapping: () => Option<RootMapping>;
  /** キー名と配列の添字を順にたどり、末尾のキーがあれば 1 始まりの行番号を返す。 */
  keyLine: (path: readonly (string | number)[]) => Option<number>;
  /** 指定した位置の値が YAML の整数かどうかを返す。 */
  isIntegerAt: (path: readonly (string | number)[]) => boolean;
}>;

/**
 * エイリアスなら参照先を、ほかのノードならそのまま返す。
 *
 * @param document 解析済みの構文木
 * @param node 値のノード
 * @returns ノードまたは参照先がなければ None
 */
function resolveNode(
  document: Document.Parsed,
  node: Node | null | undefined,
): Option<Node> {
  return Option.fromNullable(isAlias(node) ? node.resolve(document) : node);
}

/**
 * 直接の宣言を優先し、なければマージ元を先頭からたどる。
 *
 * @param document 解析済みの構文木
 * @param parent キーを探す親ノード
 * @param name キー名
 * @returns 有効なキーと値の組。該当するキーがなければ None
 */
function findMappingPair(
  document: Document.Parsed,
  parent: Node,
  name: string | number,
): Option<Pair<ParsedNode, ParsedNode>> {
  if (!isMap<ParsedNode, ParsedNode>(parent)) {
    return Option.none;
  }

  const isDefaultMergeTag = (tag: Schema["tags"][number]) =>
    tag.tag === "tag:yaml.org,2002:merge" && tag.default;
  const isMergeKey = ({ key }: Pair<ParsedNode>) =>
    isScalar(key) &&
    key.value === "<<" &&
    key.type === "PLAIN" &&
    document.schema.tags.some(isDefaultMergeTag);
  const matchesKeyName = (pair: Pair<ParsedNode>) =>
    isScalar(pair.key) && pair.key.value === name && !isMergeKey(pair);
  const direct = parent.items.find(matchesKeyName);
  if (direct) {
    return Option.some(direct);
  }

  const merge = parent.items.find(isMergeKey);
  const source = resolveNode(document, merge?.value);
  if (!Option.isSome(source)) {
    return Option.none;
  }
  const sources = isSeq<ParsedNode>(source.value)
    ? source.value.items
    : [source.value];
  for (const item of sources) {
    const pair = Option.flatMap(resolveNode(document, item), (map) =>
      findMappingPair(document, map, name),
    );
    if (Option.isSome(pair)) {
      return pair;
    }
  }
  return Option.none;
}

/**
 * 配列の添字とマージ後のマッピングキーをたどる。
 *
 * @param document 解析済みの構文木
 * @param path ルートからのキー名と配列の添字
 * @returns 指定位置の値のノード。見つからなければ None
 */
function findNodeAt(
  document: Document.Parsed,
  path: readonly (string | number)[],
): Option<Node> {
  let node = resolveNode(document, document.contents);
  for (const name of path) {
    if (!Option.isSome(node)) {
      return Option.none;
    }
    if (isSeq<ParsedNode>(node.value)) {
      node = resolveNode(document, node.value.get(name, true));
      continue;
    }
    const pair = findMappingPair(document, node.value, name);
    node = Option.flatMap(pair, ({ value }) => resolveNode(document, value));
  }
  return node;
}

/**
 * 指定されたマッピングキーの位置を原文の行に変換する。
 *
 * @param document 解析済みの構文木
 * @param lines 解析時に記録した改行位置
 * @param path ルートからのキー名と配列の添字
 * @returns キーの宣言行。該当するキーがなければ None
 */
function findKeyLine(
  document: Document.Parsed,
  lines: LineCounter,
  path: readonly (string | number)[],
): Option<number> {
  const parent = findNodeAt(document, path.slice(0, -1));
  const pair = Option.flatMap(parent, (node) =>
    findMappingPair(document, node, path[path.length - 1]),
  );
  return Option.map(pair, ({ key }) => lines.linePos(key.range[0]).line);
}

/**
 * 数値の原表記が文書のスキーマで整数に該当するか調べる。
 *
 * @param document 解析済みの構文木
 * @param path ルートからのキー名と配列の添字
 * @returns 指定位置が整数の場合に true
 */
function isIntegerAt(
  document: Document.Parsed,
  path: readonly (string | number)[],
): boolean {
  const node = findNodeAt(document, path);
  if (!Option.isSome(node)) {
    return false;
  }
  const scalar = node.value;
  if (!isScalar(scalar)) {
    return false;
  }
  if (typeof scalar.value !== "number") {
    return false;
  }

  // 1.0 や 1e0 も JavaScript では整数の 1 と区別できない。
  const { source } = scalar;
  if (source === undefined) {
    return false;
  }
  const matchesIntegerTag = ({ tag, test }: Schema["tags"][number]) =>
    tag === "tag:yaml.org,2002:int" && test?.test(source);
  return document.schema.tags.some(matchesIntegerTag);
}

/**
 * 先行するアンカーがない最初のエイリアスを探す。
 *
 * @param document 解析済みの構文木
 * @returns 未定義エイリアスの開始位置。該当しなければ None
 */
function findUnresolvedAliasOffset(document: Document.Parsed): Option<number> {
  const anchors = new Set<string>();
  let offset: Option<number> = Option.none;
  visit(document, {
    Value(_, node) {
      if (node.anchor) {
        anchors.add(node.anchor);
      }
    },
    Alias(_, node) {
      if (anchors.has(node.source)) {
        return;
      }
      offset = Option.fromNullable(node.range?.[0]);
      return visit.BREAK;
    },
  });
  return offset;
}

/**
 * ルートのキーを記述順にたどり、値だけを置換できる範囲を求める。
 *
 * @param document 解析済みの構文木
 * @returns マッピング以外またはルート自体がアンカーなら None
 */
function rootMapping(document: Document.Parsed): Option<RootMapping> {
  const root = document.contents;
  if (!isMap<ParsedNode, ParsedNode>(root)) {
    return Option.none;
  }
  if (root.anchor) {
    return Option.none;
  }
  const scalars = root.items.flatMap(({ key, value }) => {
    if (!isScalar(key)) {
      return [];
    }
    if (typeof key.value !== "string") {
      return [];
    }
    if (!isScalar(value)) {
      return [];
    }
    // アンカーの置換は別の参照先に及び、ブロックスカラーの範囲にはコメントも入る。
    const block =
      value.type === "BLOCK_LITERAL" || value.type === "BLOCK_FOLDED";
    const unsafe = block || value.anchor;
    if (unsafe) {
      return [];
    }
    const [start, end] = value.range;
    return [{ key: key.value, start, end }];
  });
  return Option.some({
    start: root.range[0],
    flow: root.flow === true,
    scalars,
  });
}

/** YAML ファイルの読み込み。 */
export const YamlDocument = {
  /**
   * UTF-8 デコード済みの原文を解析する。
   *
   * @param source ファイル全体の文字列
   * @returns 1 文書として読み込めた結果、または読込エラー
   */
  parse(source: string): Result<YamlDocument, YamlDiagnostic> {
    const lines = new LineCounter();
    let parsed: Option<Document.Parsed> = Option.none;

    try {
      const [document, second] = parseAllDocuments(source, {
        lineCounter: lines,
        prettyErrors: false,
        // toJS で同じプロパティ名になるキーは、解析時に重複として検出する。
        stringKeys: true,
      });

      if (!document) {
        return Result.err({ line: 1, message: "YAML 文書がありません。" });
      }
      if (second) {
        return Result.err({
          line: lines.linePos(second.range[0]).line,
          message: "1 ファイルに複数の YAML 文書があります。",
        });
      }

      // 未解決のタグは警告として解析を通過するため、値に変換する前に拒否する。
      const problem =
        document.errors[0] ??
        document.warnings.find(({ code }) => code === "TAG_RESOLVE_FAILED");
      if (problem) {
        return Result.err({
          line: lines.linePos(problem.pos[0]).line,
          message: problem.message,
        });
      }

      parsed = Option.some(document);
      return Result.ok({
        source,
        value: document.toJS(),
        rootMapping: () => rootMapping(document),
        keyLine: (path) => findKeyLine(document, lines, path),
        isIntegerAt: (path) => isIntegerAt(document, path),
      });
    } catch (error) {
      // toJS の例外はエイリアスの位置を含まないので、参照エラーのときだけ構文木をたどる。
      const offset =
        error instanceof ReferenceError
          ? Option.flatMap(parsed, findUnresolvedAliasOffset)
          : Option.none;
      return Result.err({
        line: Option.isSome(offset) ? lines.linePos(offset.value).line : 1,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },
} as const;
