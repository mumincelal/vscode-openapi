import assert from "node:assert/strict";
import * as vscode from "vscode";
import { OpenApiTreeDataProvider, type OpenApiTreeItem } from "../treeview";
import { fixtureUri } from "./helpers";

suite("tree view", () => {
  const load = async (...segments: string[]) => {
    const document = await vscode.workspace.openTextDocument(
      fixtureUri(...segments)
    );
    const provider = new OpenApiTreeDataProvider();
    await provider.updateDocument(document);
    return { document, provider };
  };

  const find = async (provider: OpenApiTreeDataProvider, labels: string[]) => {
    let item: OpenApiTreeItem | undefined;
    for (const label of labels) {
      const children = await provider.getChildren(item);
      item = children.find((child) => child.label === label);
      assert.ok(item, `Missing tree item ${label}`);
    }
    return item;
  };

  test("points operations with the same method to their own line", async () => {
    const { document, provider } = await load("v1", "openapi.yaml");

    for (const [path, operationId] of [
      ["/v1.0/users/{id}", "getUser"],
      ["/pets", "listPets"]
    ]) {
      const item = await find(provider, ["paths", path, "get"]);
      assert.ok(item?.line !== undefined);
      assert.equal(document.lineAt(item.line).text.trim(), "get:");
      assert.equal(
        document.lineAt(item.line + 1).text.trim(),
        `operationId: ${operationId}`
      );
    }
  });

  test("points array items to their own line", async () => {
    const { document, provider } = await load("v1", "openapi.yaml");
    const item = await find(provider, [
      "paths",
      "/v1.0/users/{id}",
      "post",
      "parameters",
      "id"
    ]);

    assert.ok(item?.line !== undefined);
    assert.equal(document.lineAt(item.line).text.trim(), "- name: id");
    assert.equal(
      document.lineAt(item.line - 2).text.trim(),
      "operationId: updateUser"
    );
  });

  test("is empty for other documents", async () => {
    const { provider } = await load("not-a-spec.yaml");

    assert.equal(provider.hasValidSpec, false);
    assert.deepEqual(await provider.getChildren(), []);
  });
});
