import assert from "node:assert/strict";
import { hashString } from "../utils/hash.util";

suite("hash.util", () => {
  test("is stable", () => {
    assert.equal(hashString("/a/openapi.yaml"), hashString("/a/openapi.yaml"));
  });

  test("tells apart files with the same name", () => {
    assert.notEqual(
      hashString("/api/v1/openapi.yaml"),
      hashString("/api/v2/openapi.yaml")
    );
  });
});
