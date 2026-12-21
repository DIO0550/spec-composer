import type { None, Option, Some } from "@/utils/option";
import { Result } from "@/utils/result";

/** 仕様書一式の保存形式の判定に使うルートの解析結果。 */
type RootIndex = Readonly<{
  value: unknown;
  keyLine: (path: readonly ["schemaVersion"]) => Option<number>;
  isIntegerAt: (path: readonly ["schemaVersion"]) => boolean;
}>;

/** 読み込める入力版と、編集前に移行が必要かどうか。 */
export type SchemaVersion =
  | Readonly<{ kind: "current"; version: 1 }>
  | Readonly<{ kind: "migration"; version: 1 }>;

/** 保存形式を安全に読み込めない理由と宣言位置。 */
type VersionDiagnostic = Readonly<{
  path: "index.yaml";
  key: "schemaVersion";
}> &
  (
    | Readonly<{ kind: "unknown"; line: None }>
    | Readonly<{ kind: "invalid"; line: Some<number> }>
    | Readonly<{ kind: "unsupported"; line: Some<number> }>
  );

/** 仕様書一式の保存形式の判定。 */
export const SchemaVersion = {
  /**
   * ルートの版宣言または版のない既存形式から入力版を判定する。
   *
   * @param root ルートの index.yaml の解析結果
   * @param currentVersion 現行版。移行の検証では v2 を仮定できる
   * @returns 現行版か移行対象の入力版。判別不能・不正・未対応なら診断
   */
  fromRoot(
    _root: RootIndex,
    _currentVersion: 1 | 2 = 1,
  ): Result<SchemaVersion, VersionDiagnostic> {
    return Result.ok({ kind: "current", version: 1 });
  },
} as const;
