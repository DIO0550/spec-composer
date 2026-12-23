import type {
  SchemaVersion,
  VersionDiagnostic,
} from "@/domains/specification/schema-version";
import { Result } from "@/utils/result";

/** ルートの目次を含む仕様書一式の相対パスと原文。 */
type SpecificationFiles = Readonly<
  Record<string, string> & { "index.yaml": string }
>;

/** 一段で変更を許す直接のスカラー値と、一式の変換・検証。 */
export type MigrationStep = Readonly<{
  editable: readonly Readonly<{ path: string; key: string }>[];
  transform: (files: SpecificationFiles) => Result<SpecificationFiles, string>;
  validate: (files: SpecificationFiles) => Result<void, string>;
}>;

/** 現行版と、移行元の版ごとに登録する変換。 */
type MigrationPlan = Readonly<{
  currentVersion: SchemaVersion["version"];
  steps: Readonly<Partial<Record<1 | 2, MigrationStep>>>;
}>;

/** 変換の始点と終点。 */
type MigrationStage = Readonly<{ from: 1; to: 2 } | { from: 2; to: 3 }>;

/** 移行を開始できない診断、または失敗した段階と原因。 */
type MigrationFailure =
  | VersionDiagnostic
  | Readonly<{ kind: "yaml"; path: string; line: number; message: string }>
  | (MigrationStage &
      (
        | Readonly<{ kind: "missing" }>
        | Readonly<{ kind: "transform" | "validation"; reason: string }>
        | Readonly<{ kind: "preservation"; path: string }>
      ));

/** 全段階を終えた仕様書一式と原本から変更があるファイルの差分。 */
type MigrationPreview = Readonly<{
  files: SpecificationFiles;
  changes: readonly Readonly<{ path: string; before: string; after: string }>[];
}>;

/** 仕様書一式の保存形式の移行。 */
export const SchemaMigration = {
  /**
   * 保存前に確認する移行結果をメモリ上で作る。
   *
   * @param files 原本の一式
   * @param _plan 現行版と各段階の変換。既定は v1
   * @returns 一式と差分。版の判定や移行に失敗した場合は診断のみ
   */
  preview(
    files: SpecificationFiles,
    _plan: MigrationPlan = { currentVersion: 1, steps: {} },
  ): Result<MigrationPreview, MigrationFailure> {
    return Result.ok({ files, changes: [] });
  },
} as const;
