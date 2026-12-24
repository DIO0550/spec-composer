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

type MigrationStage = (typeof Stages)[number];

/** 現行版と、移行元の版から一段分の変換を取得する規則。 */
export type SchemaMigration = Readonly<{
  currentVersion: SchemaVersion["version"];
  stepFrom: (version: MigrationStage["from"]) => Option<MigrationStep>;
}>;

/** 原文の解析と保全に必要な、保存形式ごとの操作。 */
export type MigrationFormat = Readonly<{
  parse: (
    source: string,
  ) => Result<
    Parameters<typeof SchemaVersion.fromRoot>[0],
    Readonly<{ line: number; message: string }>
  >;
  preserves: (
    change: Readonly<{
      before: string;
      after: string;
      canEdit: (key: string) => boolean;
    }>,
  ) => boolean;
  withVersion: (
    source: string,
    version: MigrationStage["to"],
  ) => Option<string>;
}>;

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
  preserves: MigrationFormat["preserves"],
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
    if (!preserves({ before: source, after: after[path], canEdit })) {
      return Option.some(path);
    }
  }
  return Option.fromNullable(
    Object.keys(after).find((path) => typeof before[path] !== "string"),
  );
}

/**
 * 旧版の宣言を維持したまま一式を変換・検証し、成功時のみ版を更新する。
 *
 * @param files 一段分の入力
 * @param stage 対象の移行区間
 * @param context 移行規則と保存形式ごとの操作
 * @returns 更新後の一式、または失敗した段階と原因
 */
function migrateStage(
  files: SpecificationFiles,
  stage: MigrationStage,
  context: Readonly<{ migration: SchemaMigration; format: MigrationFormat }>,
): Result<SpecificationFiles, MigrationFailure> {
  const { migration, format } = context;
  const step = migration.stepFrom(stage.from);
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
    format.preserves,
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
  const source = format.withVersion(candidate[Index], stage.to);
  if (!Option.isSome(source)) {
    return Result.err({ ...stage, kind: "preservation", path: Index });
  }
  return Result.ok(Object.freeze({ ...candidate, [Index]: source.value }));
}

/** 仕様書一式の移行規則。 */
export const SchemaMigration = {
  /**
   * 原文一式を一段ずつ検証し、全段階に成功した場合のみ最終差分を返す。
   *
   * @param files ルートを含む原文一式
   * @param migration 現行版と各段階の変換
   * @param format 保存形式ごとの操作
   * @returns 移行結果と差分。入力や移行が不正な場合は診断のみ
   */
  preview(
    files: SpecificationFiles,
    migration: SchemaMigration,
    format: MigrationFormat,
  ): Result<MigrationPreview, MigrationFailure> {
    const root = format.parse(files[Index]);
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
      const parsed = format.parse(source);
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
        Result.flatMap(previous, (current) =>
          migrateStage(current, stage, { migration, format }),
        ),
      Result.ok(Object.freeze({ ...files })),
    );
    return Result.map(completed, (current) => {
      const changes = Object.entries(files).flatMap(([path, before]) => {
        const after = current[path];
        return before === after ? [] : [{ path, before, after }];
      });
      return { files: current, changes };
    });
  },
} as const;
