import assert from "node:assert/strict";
import { parseDocumentContent } from "../utils/parser.util";

suite("parser.util", () => {
  test("parses documents by language", () => {
    assert.deepEqual(parseDocumentContent('{"a": 1}', "json"), { a: 1 });
    assert.deepEqual(parseDocumentContent("a: 1", "yaml"), { a: 1 });
  });

  test("detects the format of other languages", () => {
    assert.deepEqual(parseDocumentContent('{"a": 1}', "plaintext"), { a: 1 });
    assert.deepEqual(parseDocumentContent("a: 1", "plaintext"), { a: 1 });
  });

  test("reports invalid content", () => {
    assert.throws(
      () => parseDocumentContent("{", "json"),
      /Failed to parse content/
    );
  });
});
