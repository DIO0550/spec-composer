import {
  SchemaMigration as Migration,
  type MigrationStep,
  type SpecificationFiles,
} from "@/domains/specification/schema-migration";
import { YamlMigration } from "@/libs/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

export type { MigrationStep };

/** 現行版と移行元の版ごとに登録する変換。 */
type MigrationPlan = Readonly<{
  currentVersion: Migration["currentVersion"];
  steps: Readonly<
    Partial<Record<Parameters<Migration["stepFrom"]>[0], MigrationStep>>
  >;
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
 * 外部から受け取った変換・検証の例外をドメインに渡す前に失敗へ変える。
 *
 * @param step 登録した一段分の処理
 * @returns 例外も失敗として返す変換と検証
 */
function guardedStep(step: MigrationStep): MigrationStep {
  return {
    editable: step.editable,
    transform: (files) => runOperation(step.transform, files),
    validate: (files) => runOperation(step.validate, files),
  };
}

/** 仕様書一式の保存形式の移行。 */
export const SchemaMigration = {
  /**
   * 保存前に確認する移行結果をメモリ上で作る。
   *
   * @param files 原本の一式
   * @param plan 現行版と各段階の変換。既定は v1
   * @returns 一式と差分。版の判定や移行に失敗した場合は診断のみ
   */
  preview(
    files: SpecificationFiles,
    plan: MigrationPlan = { currentVersion: 1, steps: {} },
  ) {
    const migration: Migration = {
      currentVersion: plan.currentVersion,
      stepFrom: (version) =>
        Option.map(Option.fromNullable(plan.steps[version]), guardedStep),
    };
    const preview = Migration.preview(files, migration, YamlMigration);
    return Result.mapErr(preview, (error) =>
      error.kind === "syntax" ? { ...error, kind: "yaml" as const } : error,
    );
  },
} as const;
