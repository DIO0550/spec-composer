import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

/** ルートの目次を含む仕様書一式の相対パスと原文。 */
export type SpecificationFiles = Readonly<
  Record<string, string> & { "index.yaml": string }
>;

/** 製品で扱う保存形式の版。 */
export const SupportedVersions = [1] as const;

/** 先頭が v1 の保存形式の版列。 */
export type VersionList = readonly [1, ...number[]];

/** 各位置の版番号が先頭からの個数と一致する固定長の版列。 */
export type ConsecutiveVersions<V extends readonly number[]> =
  V extends readonly [...infer Rest extends number[], number]
    ? readonly [...ConsecutiveVersions<Rest>, V["length"]]
    : readonly [];

/** 次の版が存在する入力版。 */
export type SourceVersion<V extends VersionList> = Exclude<
  V[number],
  V["length"]
>;

/** 保存形式の版と、その版に対応する原文一式。 */
export type VersionedSpecification<Version extends number = 1> = Readonly<{
  version: Version;
  files: SpecificationFiles;
}>;

/** 一段で変更を許すファイルと項目の組。 */
type EditableFields = readonly Readonly<{ path: string; key: string }>[];

/** 隣り合う版だけを移行できる。 */
type MigrationStage<
  V extends VersionList,
  From extends SourceVersion<V> = SourceVersion<V>,
> = {
  [F in From]: Readonly<{ from: F; to: V[F] }>;
}[From];

/** 入力版とその版から進める区間の組。 */
type StageInput<V extends VersionList, From extends SourceVersion<V>> = {
  [F in From]: Readonly<{
    source: VersionedSpecification<F>;
    stage: MigrationStage<V, F>;
  }>;
}[From];

/** 移行を完了できなかった段階と理由。 */
export type StageFailure<V extends VersionList> = MigrationStage<V> &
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

type WithVersion<V extends VersionList> = (
  source: string,
  version: MigrationStage<V>["to"],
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
function advanceWith<V extends VersionList>(
  preserves: PreservesSource,
  withVersion: WithVersion<V>,
  run: RunOperation = (operation, files) => operation(files),
) {
  function advance(
    {
      files,
      stage,
      editable,
    }: Readonly<{
      files: SpecificationFiles;
      stage: MigrationStage<V>;
      editable: EditableFields;
    }>,
    transform: (
      source: SpecificationFiles,
    ) => Result<SpecificationFiles, string>,
    validate: ValidateCandidate,
  ): Result<SpecificationFiles, StageFailure<V>> {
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
export type AdvanceVersion<V extends VersionList> = ReturnType<
  typeof advanceWith<V>
>;

/** 入力版に応じた規則を受け取る登録先。 */
export type MigrationSteps<V extends VersionList> = {
  readonly [From in V[number]]?: From extends SourceVersion<V>
    ? ReturnType<typeof createRule<V, From>>
    : never;
};

/**
 * 編集範囲・変換・検証を、対象の入力版に固有の移行規則として固定する。
 *
 * @param editable 変更可能なファイルと項目
 * @param transform 入力版からの変換
 * @param validate 版を進める前の一式に対する検証
 * @returns 原文保全と検証を通してのみ実行できる移行規則
 */
function createRule<V extends VersionList, From extends SourceVersion<V>>(
  editable: EditableFields,
  transform: (
    source: VersionedSpecification<From>,
  ) => Result<SpecificationFiles, string>,
  validate: ValidateCandidate,
) {
  const fields = editable.map(({ path, key }) => ({ path, key }));
  return Object.freeze({
    [Apply]: (
      source: VersionedSpecification<From>,
      stage: MigrationStage<V, From>,
      advance: AdvanceVersion<V>,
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
 * 版列の隣り合う区間に移行規則を結び付ける。
 *
 * @param versions v1 からの連番
 * @returns 区間の一覧と一段ずつ移行する操作
 */
function forVersions<const V extends VersionList>(
  versions: V & ConsecutiveVersions<V>,
) {
  const supported: V = versions;
  const stages = supported
    .filter((from): from is SourceVersion<V> => from < supported.length)
    .map((from): MigrationStage<V> => ({ from, to: supported[from] }));

  function apply<From extends SourceVersion<V>>(
    { source, stage }: StageInput<V, From>,
    migration: Option<ReturnType<typeof createRule<V, From>>>,
    advance: AdvanceVersion<V>,
  ): Result<SpecificationFiles, StageFailure<V>> {
    if (source.version !== stage.from) {
      return Result.err({
        ...stage,
        kind: "transform",
        reason: `入力版 v${source.version} が移行元の版 v${stage.from} と一致しません。`,
      });
    }
    if (!Option.isSome(migration)) {
      return Result.err({ ...stage, kind: "missing" });
    }
    return migration.value[Apply](source, stage, advance);
  }

  function createStage<From extends SourceVersion<V>>(
    stage: MigrationStage<V, From>,
  ) {
    function migrate(
      source: VersionedSpecification<From>,
      migration: Option<ReturnType<typeof createRule<V, From>>>,
      advance: AdvanceVersion<V>,
    ): Result<VersionedSpecification<V[From]>, StageFailure<V>> {
      const migrated = apply<From>({ source, stage }, migration, advance);
      return Result.map(migrated, (files) => ({ version: stage.to, files }));
    }
    return { create: createRule<V, From>, migrate };
  }

  return {
    stages,
    createRule: createRule<V, SourceVersion<V>>,
    apply,
    createStage,
    advanceWith: advanceWith<V>,
  };
}

/** 版ごとの移行で共通の原文保全と版更新。 */
export const VersionedSpecification = { forVersions } as const;
