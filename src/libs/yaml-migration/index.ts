import type { MigrationStage } from "@/domains/specification/versioned-specification";
import { YamlDocument } from "@/libs/yaml-document";
import { ObjectEx } from "@/utils/object-ex";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

const VersionKey = "schemaVersion";
type TargetVersion = MigrationStage["to"];

/**
 * 許可された値を境に、元の文字列をそのまま残す区間に分ける。
 *
 * @param document 対象の YAML
 * @param canEdit キーごとの編集可否
 * @returns 値の前後にあるキーやコメントなどの原文
 */
function protectedParts(
  document: YamlDocument,
  canEdit: (key: string) => boolean,
): readonly string[] {
  const mapping = document.rootMapping();
  if (!Option.isSome(mapping)) {
    return [document.source];
  }
  const parts: string[] = [];
  let offset = 0;
  for (const { key, start, end } of mapping.value.scalars) {
    if (canEdit(key)) {
      parts.push(document.source.slice(offset, start));
      offset = end;
    }
  }
  return [...parts, document.source.slice(offset)];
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
  version: TargetVersion,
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
  version: TargetVersion,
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
 * 編集可能な値の間にある原文がすべて一致するか調べる。
 *
 * @param canEdit キーごとの編集可否
 * @returns 原文を保てない場合や解析できない場合は false
 */
export function preservesYaml(
  { before, after }: Readonly<{ before: string; after: string }>,
  canEdit: (key: string) => boolean,
): boolean {
  const original = YamlDocument.parse(before);
  const converted = YamlDocument.parse(after);
  const parsed = Result.isOk(original) && Result.isOk(converted);
  if (!parsed) {
    return false;
  }
  const left = protectedParts(original.value, canEdit);
  const right = protectedParts(converted.value, canEdit);
  return (
    left.length === right.length && left.every((part, i) => part === right[i])
  );
}

/**
 * 検証済みの目次に新しい版を記す。
 *
 * @param source 目次の原文
 * @param version 移行後の版
 * @returns 更新後の目次。原文を保てなければ None
 */
export function withYamlVersion(
  source: string,
  version: TargetVersion,
): Option<string> {
  const root = YamlDocument.parse(source);
  return Result.isOk(root) ? advanceVersion(root.value, version) : Option.none;
}
