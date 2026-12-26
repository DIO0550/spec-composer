import { SchemaMigration } from "@/domains/specification/schema-migration";
import {
  type SpecificationFiles,
  VersionedSpecification,
} from "@/domains/specification/versioned-specification";
import { YamlDocument } from "@/libs/yaml-document";
import { preservesYaml, withYamlVersion } from "@/libs/yaml-migration";
import { Result } from "@/utils/result";

const previewYaml = SchemaMigration.previewWith(
  YamlDocument.parse,
  VersionedSpecification.advanceWith(
    preservesYaml,
    withYamlVersion,
    runOperation,
  ),
);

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
 * 保存前に確認する移行結果をメモリ上で作る。
 *
 * @param files 原本の一式
 * @param plan 現行版と各段階の変換。既定は v1
 * @returns 一式と差分。版の判定や移行に失敗した場合は診断のみ
 */
export function previewSchemaMigration(
  files: SpecificationFiles,
  plan: SchemaMigration = { currentVersion: 1, steps: {} },
) {
  const preview = previewYaml(files, plan);
  return Result.mapErr(preview, (error) =>
    error.kind === "syntax" ? { ...error, kind: "yaml" as const } : error,
  );
}
