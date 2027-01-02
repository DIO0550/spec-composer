import { MigrationV1ToV2 } from "@/infra/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/infra/migration-v2-to-v3";
import { SchemaVersion, type VersionDiagnostic } from "@/infra/schema-version";
import {
  type AdvanceVersion,
  type SpecificationFiles,
  type SpecificationV1,
  type SpecificationV2,
  type SpecificationV3,
  type StageFailure,
  VersionedSpecification,
} from "@/infra/versioned-specification";
import { YamlDocument } from "@/infra/yaml-document";
import { preservesYaml, withYamlVersion } from "@/infra/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** 現行版と、入力版に対応する移行規則。 */
export type SchemaMigration = Readonly<{
  currentVersion: SchemaVersion["version"];
  steps: Readonly<{ 1?: MigrationV1ToV2; 2?: MigrationV2ToV3 }>;
}>;

const Index = "index.yaml";

type ParseSource = (
  source: string,
) => Result<
  Parameters<typeof SchemaVersion.fromRoot>[0],
  Readonly<{ line: number; message: string }>
>;

/** 入力版か構文の誤り、または失敗した移行段階。 */
type MigrationFailure =
  | VersionDiagnostic
  | Readonly<{ kind: "syntax"; path: string; line: number; message: string }>
  | StageFailure;

/** 全段階を終えた仕様書一式と原本から変更があるファイルの差分。 */
type MigrationResult = Readonly<{
  files: SpecificationFiles;
  changes: readonly Readonly<{ path: string; before: string; after: string }>[];
}>;

/**
 * 旧版から現行版まで、必要な移行だけを順番に適用する。
 *
 * @param source 入力版を確認した一式
 * @param migration 現行版と移行規則
 * @param advance 原文保全と検証を経て版を進める操作
 * @returns 現行版の一式。移行失敗時は段階と原因のみ
 */
function migrateToCurrent(
  source: SpecificationV1 | SpecificationV2,
  migration: SchemaMigration,
  advance: AdvanceVersion,
): Result<SpecificationV2 | SpecificationV3, StageFailure> {
  const second =
    source.version === 1
      ? MigrationV1ToV2.migrate(
          source,
          Option.fromNullable(migration.steps[1]),
          advance,
        )
      : Result.ok(source);
  if (migration.currentVersion === 2) {
    return second;
  }
  return Result.flatMap(second, (v2) =>
    MigrationV2ToV3.migrate(
      v2,
      Option.fromNullable(migration.steps[2]),
      advance,
    ),
  );
}

/**
 * 原文一式の保存形式に合わせて、移行後の差分を計算する関数を作る。
 *
 * @param parse 原文の解析
 * @param advance 原文保全と検証を経て版を進める操作
 * @returns すべての移行に成功した場合に限り一式と差分を返す関数
 */
function migrateWith(parse: ParseSource, advance: AdvanceVersion) {
  return function migrateFiles(
    files: SpecificationFiles,
    migration: SchemaMigration,
  ): Result<MigrationResult, MigrationFailure> {
    const root = parse(files[Index]);
    if (!Result.isOk(root)) {
      return Result.err({ kind: "syntax", path: Index, ...root.error });
    }
    const decision = SchemaVersion.fromRoot(
      root.value,
      migration.currentVersion,
    );
    if (!Result.isOk(decision)) {
      return decision;
    }
    if (decision.value.kind === "current") {
      return Result.ok({ files, changes: [] });
    }
    for (const [path, source] of Object.entries(files)) {
      if (path === Index) {
        continue;
      }
      const parsed = parse(source);
      if (!Result.isOk(parsed)) {
        return Result.err({ kind: "syntax", path, ...parsed.error });
      }
    }
    const completed = migrateToCurrent(
      { files, version: decision.value.version },
      migration,
      advance,
    );
    return Result.map(completed, ({ files: current }) => {
      const changes = Object.entries(files).flatMap(([path, before]) => {
        const after = current[path];
        return before === after ? [] : [{ path, before, after }];
      });
      return { files: current, changes };
    });
  };
}

/**
 * 例外の理由を、文字列化やプロパティ参照の失敗を外に出さずに取り出す。
 *
 * @param error 変換または検証が投げた値
 * @returns 読み取れた文字列。理由を取り出せない場合は共通の診断
 */
function exceptionReason(error: unknown): string {
  const unknownReason = "移行処理で理由を取得できない例外が発生しました。";
  try {
    const reason = error instanceof Error ? error.message : error;
    return typeof reason === "string" ? reason : unknownReason;
  } catch {
    return unknownReason;
  }
}

/**
 * 変換・検証から漏れた例外も段階ごとの失敗として扱う。
 *
 * @param operation 対象の変換または検証
 * @param files 原文一式の凍結済みコピー
 * @returns 処理の結果。例外は理由を持つ失敗に変換する
 */
function runOperation<T>(
  operation: (files: SpecificationFiles) => Result<T, string>,
  files: SpecificationFiles,
): Result<T, string> {
  try {
    return operation(files);
  } catch (error) {
    return Result.err(exceptionReason(error));
  }
}

const migrateYaml = migrateWith(
  YamlDocument.parse,
  VersionedSpecification.advanceWith(
    preservesYaml,
    withYamlVersion,
    runOperation,
  ),
);

/**
 * YAML の仕様書一式をメモリ上で現行版に移行する。
 *
 * @param files 原本の一式
 * @param migration 現行版と各段階の変換。既定は v1
 * @returns 一式と差分。版の判定や移行に失敗した場合は診断のみ
 */
function migrate(
  files: SpecificationFiles,
  migration: SchemaMigration = { currentVersion: 1, steps: {} },
) {
  const result = migrateYaml(files, migration);
  return Result.mapErr(result, (error) =>
    error.kind === "syntax" ? { ...error, kind: "yaml" as const } : error,
  );
}

/** 仕様書一式の段階移行と原本との差分の計算。 */
export const SchemaMigration = { migrate, migrateWith } as const;
