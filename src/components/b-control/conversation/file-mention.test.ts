import { describe, expect, it } from "vitest";

import { getFileMentionInputAtCursor, getFileMentionTokenKey } from "./file-mention";

describe("file mention input", () => {
  it("recognizes a path token at the start of text", () => {
    expect(getFileMentionInputAtCursor("@src/lib.rs", 8)).toEqual({
      query: "src/lib.rs",
      from: 0,
      to: 11,
    });
  });

  it("recognizes a path token after whitespace", () => {
    expect(getFileMentionInputAtCursor("Read @src/lib.rs", 13)).toEqual({
      query: "src/lib.rs",
      from: 5,
      to: 16,
    });
  });

  it("recognizes an empty query after the at sign", () => {
    expect(getFileMentionInputAtCursor("@", 1)).toEqual({ query: "", from: 0, to: 1 });
  });

  it("identifies a token by its range and query for dismissal tracking", () => {
    expect(getFileMentionTokenKey({ from: 4, to: 7, query: "src" })).toBe("4:7:src");
  });

  it("does not recognize a token when the cursor is outside it", () => {
    expect(getFileMentionInputAtCursor("@src rest", 7)).toBeNull();
    expect(getFileMentionInputAtCursor("@src", 0)).toBeNull();
  });

  it("does not recognize an at sign in an email address", () => {
    expect(getFileMentionInputAtCursor("person@example.com", 9)).toBeNull();
  });

  it("does not recognize an at sign embedded in a word", () => {
    expect(getFileMentionInputAtCursor("word@file", 8)).toBeNull();
  });
});
