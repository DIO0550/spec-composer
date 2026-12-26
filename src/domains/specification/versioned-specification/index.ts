import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** ルートの目次を含む仕様書一式の相対パスと原文。 */
export type SpecificationFiles = Readonly<
  Record<string, string> & { "index.yaml": string }
>;

/** v1 と識別された原文一式。 */
export type SpecificationV1 = Readonly<{
  version: 1;
  files: SpecificationFiles;
}>;

/** v2 と識別された原文一式、または v1 からの移行結果。 */
export type SpecificationV2 = Readonly<{
  version: 2;
  files: SpecificationFiles;
}>;

/** v3 と識別された原文一式、または v2 からの移行結果。 */
export type SpecificationV3 = Readonly<{
  version: 3;
  files: SpecificationFiles;
}>;

/** 保存形式の版と、その版に対応する原文一式。 */
export type VersionedSpecification =
  | SpecificationV1
  | SpecificationV2
  | SpecificationV3;

/** 一段で変更を許すファイルと項目の組。 */
type EditableFields = readonly Readonly<{ path: string; key: string }>[];

/** 入力版とその版から進める区間の組。 */
type StageInput =
  | Readonly<{ source: SpecificationV1; stage: Readonly<{ from: 1; to: 2 }> }>
  | Readonly<{ source: SpecificationV2; stage: Readonly<{ from: 2; to: 3 }> }>;

/** 隣り合う版だけを移行できる。 */
export type MigrationStage = StageInput["stage"];

/** 移行を完了できなかった段階と理由。 */
export type StageFailure = MigrationStage &
  (
    | Readonly<{ kind: "missing" }>
    | Readonly<{ kind: "transform" | "validation"; reason: string }>
    | Readonly<{ kind: "preservation"; path: string }>
  );

const Index = "index.yaml";
const Checked = Symbol();
const Apply = Symbol();

type PreservesSource = (
  change: Readonly<{ before: string; after: string }>,
  canEdit: (key: string) => boolean,
) => boolean;

type WithVersion = (
  source: string,
  version: MigrationStage["to"],
) => Option<string>;

type RunOperation = <T>(
  operation: (files: SpecificationFiles) => Result<T, string>,
  files: SpecificationFiles,
) => Result<T, string>;

type ValidateCandidate = (files: SpecificationFiles) => Result<void, string>;

/**
 * パスやキーに区切り文字が含まれても区別できるよう、パスの長さを先頭に置く。
 *
 * @returns 変更を許可するファイルとキーの組の識別子
 */
function fieldId({ path, key }: EditableFields[number]): string {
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
  editable: EditableFields,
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
 * 保存形式の操作を受け取り、原文保全と検証が成功した場合だけ版を進める関数を作る。
 *
 * @param preserves 編集対象以外の原文比較
 * @param withVersion 検証後の版の反映
 * @param run 外部の変換・検証で発生した例外を失敗に変換する処理
 * @returns 一段の移行後の一式または失敗した段階と原因を返す関数
 */
function advanceWith(
  preserves: PreservesSource,
  withVersion: WithVersion,
  run: RunOperation = (operation, files) => operation(files),
) {
  function advance(
    {
      files,
      stage,
      editable,
    }: Readonly<{
      files: SpecificationFiles;
      stage: MigrationStage;
      editable: EditableFields;
    }>,
    transform: (
      source: SpecificationFiles,
    ) => Result<SpecificationFiles, string>,
    validate: ValidateCandidate,
  ): Result<SpecificationFiles, StageFailure> {
    const transformed = run(transform, Object.freeze({ ...files }));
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
      editable,
      preserves,
    );
    if (Option.isSome(unpreserved)) {
      return Result.err({
        ...stage,
        kind: "preservation",
        path: unpreserved.value,
      });
    }
    const validated = run(validate, candidate);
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
  return Object.freeze(Object.assign(advance, { [Checked]: true as const }));
}

/** 原文保全と検証を経て版を進める操作。 */
export type AdvanceVersion = ReturnType<typeof advanceWith>;

/**
 * 編集範囲・変換・検証を、対象の入力版に固有の移行規則として固定する。
 *
 * @param editable 変更可能なファイルと項目
 * @param transform 入力版からの変換
 * @param validate 版を進める前の一式に対する検証
 * @returns 原文保全と検証を通してのみ実行できる移行規則
 */
function createRule<Source extends SpecificationV1 | SpecificationV2>(
  editable: EditableFields,
  transform: (source: Source) => Result<SpecificationFiles, string>,
  validate: ValidateCandidate,
) {
  const fields = editable.map(({ path, key }) => ({ path, key }));
  return Object.freeze({
    [Apply]: (
      source: Source,
      stage: MigrationStage,
      advance: AdvanceVersion,
    ) => {
      return advance(
        { files: source.files, stage, editable: fields },
        (files) => transform({ ...source, files }),
        validate,
      );
    },
  });
}

/**
 * この段階の移行規則を適用して、検証済みの一式を返す。
 *
 * @param migration 対象の段階に登録された移行規則
 * @param advance 原文保全と版更新の操作
 * @returns 移行が未登録の場合や適用できない場合は段階と原因
 */
function apply<Source extends SpecificationV1 | SpecificationV2>(
  { source, stage }: StageInput & Readonly<{ source: Source }>,
  migration: Option<ReturnType<typeof createRule<Source>>>,
  advance: AdvanceVersion,
): Result<SpecificationFiles, StageFailure> {
  if (!Option.isSome(migration)) {
    return Result.err({ ...stage, kind: "missing" });
  }
  return migration.value[Apply](source, stage, advance);
}

/** 版ごとの移行で共通の原文保全と版更新。 */
export const VersionedSpecification = {
  createRule,
  apply,
  advanceWith,
} as const;
