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

/** YAML ファイルの読み込み。 */
export const YamlDocument = {
  /**
   * UTF-8 デコード済みの原文を解析する。
   *
   * @param _source ファイル全体の文字列
   * @returns 1 文書として読み込めた結果、または読込エラー
   */
  parse(_source: string): Result<YamlDocument, YamlDiagnostic> {
    return Result.ok({ source: "", value: null, keyLine: () => Option.none });
  },
} as const;
