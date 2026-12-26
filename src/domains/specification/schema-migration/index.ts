import { MigrationV1ToV2 } from "@/domains/specification/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/domains/specification/migration-v2-to-v3";
import {
  SchemaVersion,
  type VersionDiagnostic,
} from "@/domains/specification/schema-version";
import type {
  AdvanceVersion,
  SpecificationFiles,
  SpecificationV1,
  SpecificationV2,
  SpecificationV3,
  StageFailure,
} from "@/domains/specification/versioned-specification";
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
type MigrationPreview = Readonly<{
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
function previewWith(parse: ParseSource, advance: AdvanceVersion) {
  return function preview(
    files: SpecificationFiles,
    migration: SchemaMigration,
  ): Result<MigrationPreview, MigrationFailure> {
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

/** 仕様書一式の移行規則。 */
export const SchemaMigration = { previewWith } as const;
