import assert from "node:assert/strict";
import {
  appendPointer,
  buildPositionIndex,
  findLine,
  resolvePointer
} from "../utils/position.util";

suite("position.util", () => {
  test("tells apart keys with the same name", () => {
    const lines = buildPositionIndex("a:\n  get: 1\nb:\n  get: 2\n");

    assert.equal(findLine(lines, "/a/get"), 1);
    assert.equal(findLine(lines, "/b/get"), 3);
  });

  test("escapes slashes and tildes in pointers", () => {
    assert.equal(appendPointer("/paths", "/a~b"), "/paths/~1a~0b");

    const lines = buildPositionIndex("paths:\n  /v1.0/a~b/{id}:\n    get: 1\n");
    const pointer = appendPointer("/paths", "/v1.0/a~b/{id}");

    assert.equal(findLine(lines, appendPointer(pointer, "get")), 2);
  });

  test("indexes array items", () => {
    const lines = buildPositionIndex("a:\n  - x: 1\n    y: 2\n  - 3\n");

    assert.equal(findLine(lines, "/a/0"), 1);
    assert.equal(findLine(lines, "/a/0/y"), 2);
    assert.equal(findLine(lines, "/a/1"), 3);
  });

  test("resolves aliased nodes to the line of the alias", () => {
    const lines = buildPositionIndex("a: &x\n  b: 1\nc:\n  d: *x\n");

    assert.equal(findLine(lines, "/c/d/b"), 3);
  });

  test("skips complex keys", () => {
    const lines = buildPositionIndex("? {a: 1}\n: {b: 2}\nc: 3\n");

    assert.equal(findLine(lines, "/c"), 2);
    assert.equal(lines.size, 1);
  });

  test("supports JSON indented with tabs", () => {
    const lines = buildPositionIndex(
      '{\n\t"a": {\n\t\t"b": [\n\t\t\t1\n\t\t]\n\t}\n}'
    );

    assert.equal(findLine(lines, "/a/b"), 2);
    assert.equal(findLine(lines, "/a/b/0"), 3);
  });

  test("supports every line break of VS Code", () => {
    for (const lineBreak of ["\n", "\r\n", "\r"]) {
      const lines = buildPositionIndex(
        ["a: 1", "b: 2", "c: 3"].join(lineBreak)
      );

      assert.equal(findLine(lines, "/c"), 2);
    }
  });

  test("returns undefined for unknown nodes", () => {
    assert.equal(findLine(buildPositionIndex("a: 1\n"), "/b"), undefined);
    assert.equal(findLine(new Map(), ""), undefined);
  });

  test("knows the range of keys and scalar values", () => {
    const content = 'a: "x y"\nb: [1, {c: 2}]\n';
    const positions = buildPositionIndex(content);
    const a = positions.get("/a");
    const item = positions.get("/b/1");

    assert.equal(content.slice(a?.start, a?.end), "a");
    assert.deepEqual(a?.value, { text: "x y", start: 4, end: 7 });
    assert.equal(content.slice(item?.start), "{c: 2}]\n");
    assert.equal(item?.end, undefined);
    assert.equal(item?.value, undefined);
  });

  test("follows $refs back to the source", () => {
    const positions = buildPositionIndex(`a: {$ref: "#/b~1c"}
b/c: {$ref: "#/d%20e"}
d e: {x: 1}
f: {$ref: "./other.yaml"}
loop: {$ref: "#/loop"}
`);

    assert.equal(resolvePointer(positions, "/a/x"), "/d e/x");
    assert.equal(resolvePointer(positions, "/a"), "/d e");
    assert.equal(resolvePointer(positions, "/d e/x"), "/d e/x");
    assert.equal(resolvePointer(positions, "/f/x/y"), "/f/$ref");
    assert.equal(resolvePointer(positions, "/loop/x"), "/loop/x");
  });
});
