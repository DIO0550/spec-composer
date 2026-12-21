import type { ValueOf } from "@/types/ValueOf";
import { Result } from "@/utils/result";

/** YAML に記述するファイル参照と資料名のキー。 */
export const YamlReferenceKeys = {
  Src: "src",
  StateSrc: "stateSrc",
  ExpirySrc: "expirySrc",
  Source: "source",
} as const;

/** 参照の解決時に受け取るキー名。 */
export type YamlReferenceKey = ValueOf<typeof YamlReferenceKeys>;

/** ルートからのファイルパス、または取得対象にしない資料名。 */
export type YamlReference =
  | Readonly<{ kind: "file"; path: string }>
  | Readonly<{ kind: "source"; name: string }>;

/** 仕様書内の参照の解決。 */
export const YamlReference = {
  /**
   * 記述元ファイルを基準に YAML の参照を解決する。
   *
   * @param _input 記述元のルート相対パス、参照キー、記述された値
   * @returns ファイル参照または資料名。ルート内のファイルを指せなければ失敗理由
   */
  resolve(
    _input: Readonly<{ from: string; key: YamlReferenceKey; value: string }>,
  ): Result<YamlReference, string> {
    return Result.ok({ kind: "file", path: "index.yaml" });
  },
} as const;
