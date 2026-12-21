import type { ValueOf } from "@/types/ValueOf";
import { Result } from "@/utils/result";

/** YAML に記述するファイル参照と資料名のキー。 */
export const YamlReferenceKeys = {
  Src: "src",
  StateSrc: "stateSrc",
  ExpirySrc: "expirySrc",
  Source: "source",
} as const;

/** 参照の解決時に受け取るキー名。 */
export type YamlReferenceKey = ValueOf<typeof YamlReferenceKeys>;

/** ルートからのファイルパス、または取得対象にしない資料名。 */
export type YamlReference =
  | Readonly<{ kind: "file"; path: string }>
  | Readonly<{ kind: "source"; name: string }>;

const Scheme = /^[a-z][a-z0-9+.-]*:/i;

/**
 * 起点のディレクトリからファイルまでの各階層をルート相対に正規化する。
 *
 * @param path 記述されたファイルパス
 * @param directory 起点のディレクトリをルートから順に並べたもの
 * @returns ルートからの各階層。絶対パス・ドライブ付きのパス・URL・ルート越え・ファイル名の欠落は失敗
 */
function resolvePath(
  path: string,
  directory: readonly string[],
): Result<readonly string[], string> {
  const hasForbiddenPrefix = /^[\\/]/.test(path) || Scheme.test(path);
  if (hasForbiddenPrefix) {
    return Result.err("絶対パス、ドライブ付きのパス、URL は指定できません。");
  }

  const segments = path.split(/[\\/]+/);
  const fileName = segments[segments.length - 1];
  if (["", ".", ".."].includes(fileName)) {
    return Result.err("ファイル名がありません。");
  }

  // 深いパスでも階層ごとの配列コピーを避けるため、この関数内だけでスタックを更新する。
  const parts = [...directory];
  for (const segment of segments) {
    if (segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (parts.length === 0) {
        return Result.err("参照がルートを越えています。");
      }
      parts.pop();
      continue;
    }
    const isRootScheme = parts.length === 0 && Scheme.test(segment);
    if (isRootScheme) {
      return Result.err("URL やドライブ付きのパスは指定できません。");
    }
    parts.push(segment);
  }
  return Result.ok(parts);
}

/** 仕様書内の参照の解決。 */
export const YamlReference = {
  /**
   * 記述元ファイルを基準に YAML の参照を解決する。
   *
   * @param input 記述元のルート相対パス、参照キー、記述された値
   * @returns ファイル参照または資料名。ルート内のファイルを指せなければ失敗理由
   */
  resolve(
    input: Readonly<{ from: string; key: YamlReferenceKey; value: string }>,
  ): Result<YamlReference, string> {
    if (input.key === YamlReferenceKeys.Source) {
      return Result.ok({ kind: "source", name: input.value });
    }

    const origin = resolvePath(input.from, []);
    if (!Result.isOk(origin)) {
      return origin;
    }

    const target = resolvePath(input.value, origin.value.slice(0, -1));
    return Result.map(target, (parts) => ({
      kind: "file",
      path: parts.join("/"),
    }));
  },
} as const;
