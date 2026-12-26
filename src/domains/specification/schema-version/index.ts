import {
  YamlReference,
  YamlReferenceKeys,
} from "@/domains/specification/yaml-reference";
import { ObjectEx } from "@/utils/object-ex";
import { type None, Option, type Some } from "@/utils/option";
import { Result } from "@/utils/result";

/** 仕様書一式の保存形式の判定に使うルートの解析結果。 */
type RootIndex = Readonly<{
  value: unknown;
  keyLine: (path: readonly ["schemaVersion"]) => Option<number>;
  isIntegerAt: (path: readonly ["schemaVersion"]) => boolean;
}>;

/** 読み込める入力版と、編集前に移行が必要かどうか。 */
export type SchemaVersion =
  | Readonly<{ kind: "current"; version: 1 | 2 | 3 }>
  | Readonly<{ kind: "migration"; version: 1 | 2 }>;

/** 保存形式を安全に読み込めない理由と宣言位置。 */
export type VersionDiagnostic = Readonly<{
  path: "index.yaml";
  key: "schemaVersion";
}> &
  (
    | Readonly<{ kind: "unknown"; line: None }>
    | Readonly<{ kind: "invalid"; line: Some<number> }>
    | Readonly<{ kind: "unsupported"; line: Some<number> }>
  );

const VersionLocation = { path: "index.yaml", key: "schemaVersion" } as const;

/**
 * 空でない表題を持つ目次のマッピングか調べる。
 *
 * @param value 目次のルートまたは書籍の解析値
 * @returns 表題が空でない文字列のとき true
 */
function isTitledMapping(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (!ObjectEx.isObject(value)) {
    return false;
  }
  return typeof value.title === "string" && value.title.length > 0;
}

/**
 * 書籍の表題とルート内の参照を確認する。
 *
 * @param book 目次の書籍の解析値
 * @returns 表題と参照が v1 の条件を満たすとき true
 */
function isV1Book(book: unknown): boolean {
  if (!isTitledMapping(book)) {
    return false;
  }
  if (typeof book.src !== "string") {
    return false;
  }
  const reference = YamlReference.resolve({
    from: VersionLocation.path,
    key: YamlReferenceKeys.Src,
    value: book.src,
  });
  return Result.isOk(reference);
}

/**
 * 版のない目次が v1 の識別条件を満たすか調べる。
 *
 * @param value ルートの解析値
 * @returns 仕様書一式の入口と識別できるとき true
 */
function isV1Root(value: unknown): boolean {
  if (!isTitledMapping(value)) {
    return false;
  }
  const { books } = value;
  if (!Array.isArray(books)) {
    return false;
  }
  return books.length > 0 && books.every(isV1Book);
}

/** 仕様書一式の保存形式の判定。 */
export const SchemaVersion = {
  /**
   * ルートの版宣言または版のない既存形式から入力版を判定する。
   *
   * @param root ルートの index.yaml の解析結果
   * @param currentVersion 現行版。移行の検証では v2・v3 を仮定できる
   * @returns 現行版か移行対象の入力版。判別不能・不正・未対応なら診断
   */
  fromRoot(
    root: RootIndex,
    currentVersion: 1 | 2 | 3 = 1,
  ): Result<SchemaVersion, VersionDiagnostic> {
    const line = root.keyLine([VersionLocation.key]);
    const declared = Option.isSome(line);
    const unrecognized = !declared && !isV1Root(root.value);
    if (unrecognized) {
      return Result.err({ ...VersionLocation, kind: "unknown", line });
    }

    if (declared) {
      const version = ObjectEx.isObject(root.value) && root.value.schemaVersion;
      const positive = typeof version === "number" && version > 0;
      const valid = positive && root.isIntegerAt([VersionLocation.key]);
      if (!valid) {
        return Result.err({ ...VersionLocation, kind: "invalid", line });
      }
      if (version === currentVersion) {
        return Result.ok({ kind: "current", version });
      }
      const previous = version === 2 && currentVersion === 3;
      if (previous) {
        return Result.ok({ kind: "migration", version });
      }
      if (version !== 1) {
        return Result.err({ ...VersionLocation, kind: "unsupported", line });
      }
    }

    const kind = currentVersion === 1 ? "current" : "migration";
    return Result.ok({ kind, version: 1 });
  },
} as const;
