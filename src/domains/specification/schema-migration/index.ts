import {
  SchemaVersion,
  type VersionDiagnostic,
} from "@/domains/specification/schema-version";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** ルートの目次を含む仕様書一式の相対パスと原文。 */
export type SpecificationFiles = Readonly<
  Record<string, string> & { "index.yaml": string }
>;

/** 一段で変更を許す項目と、一式の変換・検証。 */
export type MigrationStep = Readonly<{
  editable: readonly Readonly<{ path: string; key: string }>[];
  transform: (files: SpecificationFiles) => Result<SpecificationFiles, string>;
  validate: (files: SpecificationFiles) => Result<void, string>;
}>;

const Index = "index.yaml";
const Stages = [
  { from: 1, to: 2 },
  { from: 2, to: 3 },
] as const;

/** 一回の移行で許可する移行元と移行先の組。 */
export type MigrationStage = (typeof Stages)[number];

/** 現行版と、移行元の版ごとに登録された一段分の移行規則。 */
export type SchemaMigration = Readonly<{
  currentVersion: SchemaVersion["version"];
  steps: Readonly<Partial<Record<MigrationStage["from"], MigrationStep>>>;
}>;

type ParseSource = (
  source: string,
) => Result<
  Parameters<typeof SchemaVersion.fromRoot>[0],
  Readonly<{ line: number; message: string }>
>;

type PreservesSource = (
  change: Readonly<{ before: string; after: string }>,
  canEdit: (key: string) => boolean,
) => boolean;

type WithVersion = (
  source: string,
  version: MigrationStage["to"],
) => Option<string>;

/** 移行を開始できない診断、または失敗した段階と原因。 */
type MigrationFailure =
  | VersionDiagnostic
  | Readonly<{ kind: "syntax"; path: string; line: number; message: string }>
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

/**
 * パスやキーに区切り文字が含まれても区別できるよう、パスの長さを先頭に置く。
 *
 * @returns 変更を許可するファイルとキーの組の識別子
 */
function fieldId({ path, key }: MigrationStep["editable"][number]): string {
  return `${path.length}:${path}:${key}`;
}

/**
 * ファイルの増減と許可された項目以外の変更を調べる。
 *
 * @param files 変換前後の一式
 * @param editable 変更可能な項目
 * @param preserves 保存形式ごとの原文比較
 * @returns 保全できない最初のパス。すべて保持した場合は None
 */
function findUnpreservedPath(
  files: Readonly<{ before: SpecificationFiles; after: SpecificationFiles }>,
  editable: MigrationStep["editable"],
  preserves: PreservesSource,
): Option<string> {
  const { before, after } = files;
  const allowed = editable.filter(
    ({ path, key }) => path !== Index || key !== "schemaVersion",
  );
  const paths = new Set(allowed.map(({ path }) => path));
  const fields = new Set(allowed.map(fieldId));
  for (const [path, source] of Object.entries(before)) {
    if (source === after[path]) {
      continue;
    }
    const editableFile = paths.has(path) && typeof after[path] === "string";
    if (!editableFile) {
      return Option.some(path);
    }
    const canEdit = (key: string) => fields.has(fieldId({ path, key }));
    if (!preserves({ before: source, after: after[path] }, canEdit)) {
      return Option.some(path);
    }
  }
  return Option.fromNullable(
    Object.keys(after).find((path) => typeof before[path] !== "string"),
  );
}

/**
 * 保存形式に合わせて、全段階に成功したときだけ最終差分を返す関数を作る。
 *
 * @param parse 原文の解析
 * @param preserves 編集対象以外の原文の比較
 * @param withVersion 検証後の版の書き換え
 * @returns 原文一式と移行規則から保存候補または診断を返す関数
 */
function previewWith(
  parse: ParseSource,
  preserves: PreservesSource,
  withVersion: WithVersion,
) {
  /**
   * 旧版の宣言を維持したまま一式を変換・検証し、成功時のみ版を更新する。
   *
   * @param files 一段分の入力
   * @param stage 対象の移行区間
   * @param step 対象の版に登録された移行規則
   * @returns 更新後の一式、または失敗した段階と原因
   */
  function migrateStage(
    files: SpecificationFiles,
    stage: MigrationStage,
    step: Option<MigrationStep>,
  ): Result<SpecificationFiles, MigrationFailure> {
    if (!Option.isSome(step)) {
      return Result.err({ ...stage, kind: "missing" });
    }
    const transformed = step.value.transform(files);
    if (!Result.isOk(transformed)) {
      return Result.err({
        ...stage,
        kind: "transform",
        reason: transformed.error,
      });
    }
    const candidate = Object.freeze({ ...transformed.value });
    const unpreserved = findUnpreservedPath(
      { before: files, after: candidate },
      step.value.editable,
      preserves,
    );
    if (Option.isSome(unpreserved)) {
      return Result.err({
        ...stage,
        kind: "preservation",
        path: unpreserved.value,
      });
    }
    const validated = step.value.validate(candidate);
    if (!Result.isOk(validated)) {
      return Result.err({
        ...stage,
        kind: "validation",
        reason: validated.error,
      });
    }
    const source = withVersion(candidate[Index], stage.to);
    if (!Option.isSome(source)) {
      return Result.err({ ...stage, kind: "preservation", path: Index });
    }
    return Result.ok(Object.freeze({ ...candidate, [Index]: source.value }));
  }

  /**
   * 移行対象の段階だけに変換と検証を適用する。
   *
   * @param files ルートを含む原文一式
   * @param migration 現行版と移行規則
   * @param prepareStep 適用直前に外部の移行規則を安全に実行できる形にする関数
   * @returns 移行後の一式と最終差分。失敗時は診断のみ
   */
  return function preview(
    files: SpecificationFiles,
    migration: SchemaMigration,
    prepareStep: (step: MigrationStep) => MigrationStep = (step) => step,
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
    const stages = Stages.filter(
      (stage) =>
        stage.from >= decision.value.version &&
        stage.to <= migration.currentVersion,
    );
    const completed = stages.reduce<
      Result<SpecificationFiles, MigrationFailure>
    >(
      (previous, stage) =>
        Result.flatMap(previous, (current) => {
          const step = Option.fromNullable(migration.steps[stage.from]);
          return migrateStage(current, stage, Option.map(step, prepareStep));
        }),
      Result.ok(Object.freeze({ ...files })),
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

/** 仕様書一式の移行規則。 */
export const SchemaMigration = { previewWith } as const;
