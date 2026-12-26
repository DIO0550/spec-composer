import { MigrationV1ToV2 } from "@/domains/specification/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/domains/specification/migration-v2-to-v3";
import type {
  SpecificationFiles,
  SpecificationV1,
  SpecificationV2,
} from "@/domains/specification/versioned-specification";
import { Result } from "@/utils/result";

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

export const EditableTitle = [{ path: Book, key: "title" }];

export function appendTitle(suffix: string) {
  return ({ files }: SpecificationV1 | SpecificationV2) =>
    Result.ok({
      ...files,
      [Book]: files[Book].replace(Comment, suffix + Comment),
    });
}

export function checkTitle(from: 1 | 2, expected: string) {
  return (files: SpecificationFiles) => {
    const candidate = libraryFiles(from, expected);
    const matches =
      files[Index] === candidate[Index] && files[Book] === candidate[Book];
    return matches
      ? Result.ok(undefined)
      : Result.err("表題または更新前の版が異なります");
  };
}

export const First = MigrationV1ToV2.create(
  EditableTitle,
  appendTitle("A"),
  checkTitle(1, "A"),
);
export const Second = MigrationV2ToV3.create(
  EditableTitle,
  appendTitle("B"),
  checkTitle(2, "AB"),
);
export const ToThird = {
  currentVersion: 3,
  steps: { 1: First, 2: Second },
} as const;
