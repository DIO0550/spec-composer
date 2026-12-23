import { Result } from "@/utils/result";
import type { MigrationStep } from "../index";

export const Index = "index.yaml";
export const Book = "books/index.yaml";
export const Books = "books: [{title: 貸出, src: books/index.yaml}]";
export const Library = `title: 図書館\n${Books}\n`;
export const Title = "title: 貸出";
export const Comment = " # 書名";
export const Extension = "x-extra:\n  color: red\n";

export function libraryFiles(version: 1 | 2 | 3, suffix = "") {
  return {
    [Index]: `# 目次\nschemaVersion: ${version} # 版\n${Library}`,
    [Book]: `${Title}${suffix}${Comment}\n${Extension}sections: [{title: 章, src: chapter.yaml}]\n`,
    "books/chapter.yaml": "title: 章\nsheets: []\n",
  };
}

export function appendTitle({
  from,
  suffix,
  expected,
}: {
  from: 1 | 2;
  suffix: string;
  expected: string;
}): MigrationStep {
  return {
    editable: [{ path: Book, key: "title" }],
    transform: (files) =>
      Result.ok({
        ...files,
        [Book]: files[Book].replace(Comment, suffix + Comment),
      }),
    validate(files) {
      const candidate = libraryFiles(from, expected);
      const matches =
        files[Index] === candidate[Index] && files[Book] === candidate[Book];
      return matches
        ? Result.ok(undefined)
        : Result.err("表題または更新前の版が異なります");
    },
  };
}

export const First = appendTitle({ from: 1, suffix: "A", expected: "A" });
export const Second = appendTitle({ from: 2, suffix: "B", expected: "AB" });
export const ToThird = {
  currentVersion: 3,
  steps: { 1: First, 2: Second },
} as const;
