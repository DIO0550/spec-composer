import {
  type Document,
  isMap,
  isScalar,
  LineCounter,
  type ParsedNode,
  parseAllDocuments,
} from "yaml";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** 読み込めなかった YAML の行と原因。 */
type YamlDiagnostic = Readonly<{
  line: number;
  message: string;
}>;

/** YAML 1 文書の原文、解析値、キーの宣言行。 */
export type YamlDocument = Readonly<{
  source: string;
  value: unknown;
  /** キー名と配列の添字を順にたどり、末尾のキーがあれば 1 始まりの行番号を返す。 */
  keyLine: (path: readonly (string | number)[]) => Option<number>;
}>;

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
  const parent = document.getIn(path.slice(0, -1), true);
  if (!isMap<ParsedNode>(parent)) {
    return Option.none;
  }
  const name = path[path.length - 1];
  const key = parent.items.find(
    ({ key }) => isScalar(key) && key.value === name,
  )?.key;
  if (!key) {
    return Option.none;
  }
  return Option.some(lines.linePos(key.range[0]).line);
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
    try {
      const lines = new LineCounter();
      const [document, second] = parseAllDocuments(source, {
        lineCounter: lines,
        prettyErrors: false,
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
      return Result.ok({
        source,
        value: document.toJS(),
        keyLine: (path) => findKeyLine(document, lines, path),
      });
    } catch (error) {
      // 値への変換例外など、位置情報を持たない失敗はファイルの先頭を示す。
      return Result.err({
        line: 1,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },
} as const;
