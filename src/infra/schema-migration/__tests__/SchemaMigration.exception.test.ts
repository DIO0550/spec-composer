import { expect, test } from "vitest";
import { MigrationV2ToV3 } from "@/infra/__tests__/migration-v2-to-v3";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Result } from "@/utils/result";
import {
  appendTitle,
  checkTitle,
  EditableTitle,
  First,
  libraryFiles,
} from "./fixtures";

const UnknownReason = "移行処理で理由を取得できない例外が発生しました。";
const Unreadable = Object.defineProperty(new Error(), "message", {
  get() {
    throw new Error("理由を読み取れません");
  },
});

test.each([
  ["変換", "transform", [{ toString: "field" }, UnknownReason]],
  ["検証", "validation", [Object.create(null), UnknownReason]],
  ["検証（理由を読めない例外）", "validation", [Unreadable, UnknownReason]],
  ["変換（Error）", "transform", [new Error("変換不可"), "変換不可"]],
  ["検証（文字列）", "validation", ["書名が不正", "書名が不正"]],
] as const)("二段目の%sで例外が発生しても原本を保ち段階と理由を返す", (_, kind, [
  error,
  reason,
]) => {
  const fail = () => {
    throw error;
  };
  const second = MigrationV2ToV3.create(
    EditableTitle,
    kind === "transform" ? fail : appendTitle("B"),
    kind === "validation" ? fail : checkTitle(2, "AB"),
  );
  const files = libraryFiles(1);
  let result: unknown;
  expect(() => {
    result = SchemaMigration.migrate(files, {
      currentVersion: 3,
      steps: { 1: First, 2: second },
    });
  }).not.toThrow();
  expect(result).toEqual(Result.err({ from: 2, to: 3, kind, reason }));
  expect(files).toEqual(libraryFiles(1));
});
