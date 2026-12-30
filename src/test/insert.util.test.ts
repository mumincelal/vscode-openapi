import assert from "node:assert/strict";
import { insertProperty } from "../utils/insert.util";
import { buildPositionIndex } from "../utils/position.util";

suite("insert.util", () => {
  const insert = (content: string, parent: string, isJson = false) => {
    const change = insertProperty(
      content,
      buildPositionIndex(content),
      parent,
      "New",
      { type: "object" },
      isJson
    );
    return (
      change &&
      content.slice(0, change.start) + change.text + content.slice(change.end)
    );
  };

  test("adds to a block, in front of the comments behind it", () => {
    assert.equal(
      insert("a:\n  b:\n    X: |\n      # text\n\n  # c\n  c: 1\n", "/a/b"),
      "a:\n  b:\n    X: |\n      # text\n    New:\n      type: object\n\n  # c\n  c: 1\n"
    );
    assert.equal(
      insert("a:\n    b:\n        X: 1", "/a/b"),
      "a:\n    b:\n        X: 1\n        New:\n            type: object"
    );
  });

  test("adds to the document itself", () => {
    assert.equal(insert("a: 1\n", ""), "a: 1\nNew:\n  type: object\n");
    assert.equal(
      insert("# c\n---\na:\n- x\n...\n", ""),
      "# c\n---\na:\n- x\nNew:\n  type: object\n...\n"
    );
    assert.equal(insert("", ""), "New:\n  type: object\n");
    assert.equal(insert("# c", ""), "# c\nNew:\n  type: object\n");
    assert.equal(
      insert("", "", true),
      '{\n  "New": {\n    "type": "object"\n  }\n}\n'
    );
  });

  test("replaces empty objects", () => {
    assert.equal(
      insert("a:\n  b: {}\n  c: 1\n", "/a/b"),
      "a:\n  b:\n    New:\n      type: object\n  c: 1\n"
    );
    assert.equal(
      insert("a:\n  b: # c\n  c: 1\n", "/a/b"),
      "a:\n  b: # c\n    New:\n      type: object\n  c: 1\n"
    );
    assert.equal(
      insert('"a":\n  "b":\n', "/a/b"),
      '"a":\n  "b":\n    New:\n      type: object\n'
    );
  });

  test("adds to brackets in YAML", () => {
    assert.equal(
      insert('a: { x: "}", y: it\'s } # }\n', "/a"),
      'a: { x: "}", y: it\'s, New: {type: object} } # }\n'
    );
    assert.equal(
      insert("a: {\n  x: 1,\n  }\n", "/a"),
      "a: {\n  x: 1,\n  New: {type: object}\n  }\n"
    );
    assert.equal(insert("{a: {}}", "/a"), "{a: {New: {type: object}}}");
  });

  test("adds to JSON", () => {
    assert.equal(
      insert('{\n\t"a": {\n\t\t"x": { "y": "}" }\n\t}\n}', "/a", true),
      '{\n\t"a": {\n\t\t"x": { "y": "}" },\n\t\t"New": {\n\t\t\t"type": "object"\n\t\t}\n\t}\n}'
    );
    assert.equal(
      insert('{\n  "a": {\n    "b": {}\n  }\n}', "/a/b", true),
      '{\n  "a": {\n    "b": {\n      "New": {\n        "type": "object"\n      }\n    }\n  }\n}'
    );
    assert.equal(
      insert('{"a":{"x":1}}', "/a", true),
      '{"a":{"x":1,"New":{"type":"object"}}}'
    );
    assert.equal(
      insert('{ "a": { "x": 1 } }', "/a", true),
      '{ "a": { "x": 1, "New": { "type": "object" } } }'
    );
  });

  test("keeps the line breaks of Windows", () => {
    assert.equal(
      insert("a:\r\n  X: 1\r\nb: 1\r\n", "/a"),
      "a:\r\n  X: 1\r\n  New:\r\n    type: object\r\nb: 1\r\n"
    );
  });

  test("does not change anything else than objects", () => {
    for (const parent of ["/a", "/b", "/c", "/none"]) {
      assert.equal(insert("a: text\nb: [1]\nc: null\n", parent), undefined);
    }
  });
});
