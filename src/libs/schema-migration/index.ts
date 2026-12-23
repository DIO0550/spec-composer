import {
  SchemaVersion,
  type VersionDiagnostic,
} from "@/domains/specification/schema-version";
import { YamlDocument } from "@/libs/yaml-document";
import { ObjectEx } from "@/utils/object-ex";
import { Option } from "@/utils/option";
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

const Index = "index.yaml";
const VersionKey = "schemaVersion";
const Stages = [
  { from: 1, to: 2 },
  { from: 2, to: 3 },
] as const;

/**
 * 許可された値を境に、元の文字列をそのまま残す区間に分ける。
 *
 * @param document 対象の YAML
 * @param keys 変更できるルート直下のキー
 * @returns 値の前後にあるキーやコメントなどの原文
 */
function protectedParts(
  document: YamlDocument,
  keys: ReadonlySet<string>,
): readonly string[] {
  const mapping = document.rootMapping();
  if (!Option.isSome(mapping)) {
    return [document.source];
  }
  const parts: string[] = [];
  let offset = 0;
  for (const { key, start, end } of mapping.value.scalars) {
    if (keys.has(key)) {
      parts.push(document.source.slice(offset, start));
      offset = end;
    }
  }
  return [...parts, document.source.slice(offset)];
}

/**
 * ファイルの増減と、許可された値以外の書き換えを調べる。
 *
 * @param files 移行前と変換後の一式
 * @param editable 変更を許可するファイルとキー
 * @returns 保全を確認できない最初のパス。すべて保持した場合は None
 */
function findUnpreservedPath(
  files: Readonly<{ before: SpecificationFiles; after: SpecificationFiles }>,
  editable: MigrationStep["editable"],
): Option<string> {
  const { before, after } = files;
  const keysByPath = new Map<string, Set<string>>();
  for (const { path, key } of editable) {
    const reserved = path === Index && key === VersionKey;
    if (reserved) {
      continue;
    }
    const keys = keysByPath.get(path) ?? new Set<string>();
    keys.add(key);
    keysByPath.set(path, keys);
  }
  const remaining = new Set(Object.keys(after));
  for (const [path, source] of Object.entries(before)) {
    if (!remaining.delete(path)) {
      return Option.some(path);
    }
    if (source === after[path]) {
      continue;
    }
    const keys = keysByPath.get(path);
    if (!keys) {
      return Option.some(path);
    }
    const original = YamlDocument.parse(source);
    const converted = YamlDocument.parse(after[path]);
    const parsed = Result.isOk(original) && Result.isOk(converted);
    if (!parsed) {
      return Option.some(path);
    }
    const left = protectedParts(original.value, keys);
    const right = protectedParts(converted.value, keys);
    const preserved =
      left.length === right.length &&
      left.every((part, i) => part === right[i]);
    if (!preserved) {
      return Option.some(path);
    }
  }
  return Option.fromNullable(remaining.values().next().value);
}

/**
 * 版を省いた目次の記述形式に合わせて先頭に版を追加する。
 *
 * @param source 目次の原文
 * @param version 追加する版
 * @returns 既存の宣言順と字下げを保った目次
 */
function insertVersion(
  source: string,
  { start, flow }: Readonly<{ start: number; flow: boolean }>,
  version: MigrationStage["to"],
): string {
  const pair = `${VersionKey}: ${version}`;
  if (flow) {
    return `${source.slice(0, start + 1)}${pair}, ${source.slice(start + 1)}`;
  }
  const prefix = source.slice(0, start);
  const indent = prefix
    .slice(prefix.lastIndexOf("\n") + 1)
    .replace(/^\uFEFF/, "");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  return `${prefix}${pair}${newline}${indent}${source.slice(start)}`;
}

/**
 * 検証に成功した目次の版を進める。
 *
 * @param root 変換済みの目次
 * @param version 移行後の版
 * @returns 版だけを更新できない場合は None
 */
function advanceVersion(
  root: YamlDocument,
  version: MigrationStage["to"],
): Option<string> {
  const mapping = root.rootMapping();
  if (!Option.isSome(mapping)) {
    return Option.none;
  }
  const scalar = mapping.value.scalars.find(({ key }) => key === VersionKey);
  const declared = Option.isSome(root.keyLine([VersionKey]));
  const indirect = declared && !scalar;
  if (indirect) {
    return Option.none;
  }
  const source = scalar
    ? `${root.source.slice(0, scalar.start)}${version}${root.source.slice(scalar.end)}`
    : insertVersion(root.source, mapping.value, version);
  const updated = YamlDocument.parse(source);
  if (!Result.isOk(updated)) {
    return Option.none;
  }
  const value = updated.value.value;
  const matches = ObjectEx.isObject(value) && value[VersionKey] === version;
  return matches ? Option.some(source) : Option.none;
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
    return Result.err(error instanceof Error ? error.message : String(error));
  }
}

/**
 * 旧版の宣言を維持したまま一式を変換・検証し、成功時のみ版を更新する。
 *
 * @param files 一段分の入力
 * @param stage 対象の移行区間
 * @param plan 現行版と登録した変換
 * @returns 更新後の一式、または失敗した段階と原因
 */
function migrateStage(
  files: SpecificationFiles,
  stage: MigrationStage,
  plan: MigrationPlan,
): Result<SpecificationFiles, MigrationFailure> {
  const step = plan.steps[stage.from];
  if (!step) {
    return Result.err({ ...stage, kind: "missing" });
  }
  const transformed = runOperation(step.transform, files);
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
    step.editable,
  );
  if (Option.isSome(unpreserved)) {
    return Result.err({
      ...stage,
      kind: "preservation",
      path: unpreserved.value,
    });
  }
  const validated = runOperation(step.validate, candidate);
  if (!Result.isOk(validated)) {
    return Result.err({
      ...stage,
      kind: "validation",
      reason: validated.error,
    });
  }
  const root = YamlDocument.parse(candidate[Index]);
  if (!Result.isOk(root)) {
    return Result.err({ ...stage, kind: "preservation", path: Index });
  }
  const source = advanceVersion(root.value, stage.to);
  if (!Option.isSome(source)) {
    return Result.err({ ...stage, kind: "preservation", path: Index });
  }
  return Result.ok(Object.freeze({ ...candidate, [Index]: source.value }));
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
  ): Result<MigrationPreview, MigrationFailure> {
    const root = YamlDocument.parse(files[Index]);
    if (!Result.isOk(root)) {
      return Result.err({ kind: "yaml", path: Index, ...root.error });
    }
    const decision = SchemaVersion.fromRoot(root.value, plan.currentVersion);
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
      const parsed = YamlDocument.parse(source);
      if (!Result.isOk(parsed)) {
        return Result.err({ kind: "yaml", path, ...parsed.error });
      }
    }
    let current = Object.freeze({ ...files });
    for (const stage of Stages) {
      const needed =
        stage.from >= decision.value.version && stage.to <= plan.currentVersion;
      if (!needed) {
        continue;
      }
      const next = migrateStage(current, stage, plan);
      if (!Result.isOk(next)) {
        return next;
      }
      current = next.value;
    }
    const changes = Object.entries(files).flatMap(([path, before]) => {
      const after = current[path];
      return before === after ? [] : [{ path, before, after }];
    });
    return Result.ok({ files: current, changes });
  },
} as const;
