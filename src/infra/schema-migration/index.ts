import { SchemaVersion, type VersionDiagnostic } from "@/infra/schema-version";
import {
  type AdvanceVersion,
  type ConsecutiveVersions,
  type MigrationSteps,
  type SourceVersion,
  type SpecificationFiles,
  type StageFailure,
  SupportedVersions,
  VersionedSpecification,
  type VersionList,
} from "@/infra/versioned-specification";
import { YamlDocument } from "@/infra/yaml-document";
import { preservesYaml, withYamlVersion } from "@/infra/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** 現行版と、入力版に対応する移行規則。 */
export type SchemaMigration<V extends VersionList = typeof SupportedVersions> =
  Readonly<{
    currentVersion: V[number];
    steps: MigrationSteps<V>;
  }>;

const Index = "index.yaml";

type ParseSource = (
  source: string,
) => Result<
  Parameters<typeof SchemaVersion.fromRoot>[0],
  Readonly<{ line: number; message: string }>
>;

/** 入力版か構文の誤り、または失敗した移行段階。 */
type MigrationFailure<V extends VersionList> =
  | VersionDiagnostic
  | Readonly<{ kind: "syntax"; path: string; line: number; message: string }>
  | StageFailure<V>;

/** 全段階を終えた仕様書一式と原本から変更があるファイルの差分。 */
type MigrationResult = Readonly<{
  files: SpecificationFiles;
  changes: readonly Readonly<{ path: string; before: string; after: string }>[];
}>;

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

/**
 * 対応する版を決め、旧版から現行版までの移行処理を作る。
 *
 * @param versions v1 からの連番
 * @returns 仕様書一式の段階移行と差分計算の操作
 */
function forVersions<const V extends VersionList>(
  versions: V & ConsecutiveVersions<V>,
) {
  const { fromRoot } = SchemaVersion.forVersions<V>(versions);
  const { stages, createStage, advanceWith } =
    VersionedSpecification.forVersions<V>(versions);

  function migrateToCurrent(
    source: VersionedSpecification<SourceVersion<V>>,
    migration: SchemaMigration<V>,
    advance: AdvanceVersion<V>,
  ): Result<SpecificationFiles, StageFailure<V>> {
    let files = source.files;
    for (const stage of stages) {
      if (stage.from < source.version) {
        continue;
      }
      if (stage.from >= migration.currentVersion) {
        break;
      }
      const migrated = createStage(stage).migrate(
        { version: stage.from, files },
        Option.fromNullable(migration.steps[stage.from]),
        advance,
      );
      if (!Result.isOk(migrated)) {
        return migrated;
      }
      files = migrated.value.files;
    }
    return Result.ok(files);
  }

  /**
   * 原文一式の保存形式に合わせて、移行後の差分を計算する関数を作る。
   *
   * @param parse 原文の解析
   * @param advance 原文保全と検証を経て版を進める操作
   * @returns すべての移行に成功した場合に限り一式と差分を返す関数
   */
  function migrateWith(parse: ParseSource, advance: AdvanceVersion<V>) {
    return function migrateFiles(
      files: SpecificationFiles,
      migration: SchemaMigration<V>,
    ): Result<MigrationResult, MigrationFailure<V>> {
      const root = parse(files[Index]);
      if (!Result.isOk(root)) {
        return Result.err({ kind: "syntax", path: Index, ...root.error });
      }
      const decision = fromRoot(root.value, migration.currentVersion);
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
      return Result.map(completed, (current) => {
        const changes = Object.entries(files).flatMap(([path, before]) => {
          const after = current[path];
          return before === after ? [] : [{ path, before, after }];
        });
        return { files: current, changes };
      });
    };
  }

  const migrateYaml = migrateWith(
    YamlDocument.parse,
    advanceWith(preservesYaml, withYamlVersion, runOperation),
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
    migration: SchemaMigration<V> = { currentVersion: 1, steps: {} },
  ) {
    const result = migrateYaml(files, migration);
    return Result.mapErr(result, (error) =>
      error.kind === "syntax" ? { ...error, kind: "yaml" as const } : error,
    );
  }

  return { migrate, migrateWith };
}

/** 仕様書一式の段階移行と原本との差分の計算。 */
export const SchemaMigration = {
  ...forVersions(SupportedVersions),
  forVersions,
} as const;
