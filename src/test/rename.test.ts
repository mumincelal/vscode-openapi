import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";
import * as vscode from "vscode";
import { RefRepository } from "../navigation/ref.repository";
import { activateExtension, fixtureUri, openFixture } from "./helpers";

suite("Rename", () => {
  const FILES = ["openapi.yaml", "models.json", "split.yaml"];

  suiteSetup(activateExtension);

  teardown(async () => {
    for (const document of vscode.workspace.textDocuments) {
      if (document.isDirty) {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand("workbench.action.files.revert");
      }
    }
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  // Finds the position of a text, a few characters into it
  const find = async (name: string, text: string) => {
    const { document } = await openFixture("rename", name);
    const index = document.getText().indexOf(text);
    assert.notEqual(index, -1, `Missing ${text}`);
    const offset = text.search(/\S/) + 1;
    return { document, position: document.positionAt(index + offset) };
  };

  const prepare = async (name: string, text: string) => {
    const { document, position } = await find(name, text);
    return vscode.commands.executeCommand<{
      range: vscode.Range;
      placeholder: string;
    }>("vscode.prepareRename", document.uri, position);
  };

  // Renames without saving, and returns the new content of each file
  const rename = async (name: string, text: string, newName: string) => {
    const { document, position } = await find(name, text);
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
      "vscode.executeDocumentRenameProvider",
      document.uri,
      position,
      newName
    );
    assert.ok(await vscode.workspace.applyEdit(edit));
    return getContents();
  };

  const getContents = () =>
    Promise.all(
      FILES.map(async (name) =>
        (
          await vscode.workspace.openTextDocument(fixtureUri("rename", name))
        ).getText()
      )
    );

  // Lists the changed lines as "file:line text", with a 1-based line
  const getChanges = (before: string[], after: string[]) =>
    FILES.flatMap((name, index) => {
      const lines = before[index].split("\n");
      return after[index]
        .split("\n")
        .map((line, i) => ({ line, i }))
        .filter(({ line, i }) => line !== lines[i])
        .map(({ line, i }) => `${name}:${i + 1} ${line.trim()}`);
    });

  // Resolves every $ref in the operations, like the preview does
  const getPaths = async (contents: string[]) => {
    const folder = await mkdtemp(path.join(tmpdir(), "openapify-"));
    try {
      await Promise.all(
        FILES.map((name, i) => writeFile(path.join(folder, name), contents[i]))
      );
      const api = await SwaggerParser.dereference(path.join(folder, FILES[0]), {
        dereference: { circular: "ignore" }
      });
      return api.paths;
    } finally {
      await rm(folder, { recursive: true });
    }
  };

  const DOG_CHANGES = [
    'openapi.yaml:37 - $ref: "#/components/schemas/Hound"',
    'openapi.yaml:42 dog: "#/components/schemas/Hound"',
    "openapi.yaml:49 Hound:",
    'openapi.yaml:55 $ref: "#/components/schemas/Hound"',
    'openapi.yaml:57 $ref: "#/components/schemas/Hound/properties/name"',
    'models.json:6 "animal": { "$ref": "openapi.yaml#/components/schemas/Hound" },'
  ];

  test("updates every reference, also in other files", async () => {
    const before = await getContents();
    const after = await rename("openapi.yaml", "    Dog:", "Hound");

    assert.deepEqual(getChanges(before, after), DOG_CHANGES);
    assert.deepEqual(await getPaths(after), await getPaths(before));
  });

  test("starts from a reference in another file", async () => {
    const before = await getContents();
    const after = await rename("models.json", "openapi.yaml#\\/", "Hound");

    assert.deepEqual(getChanges(before, after), DOG_CHANGES);
  });

  test("updates $refs that pass through another $ref", async () => {
    const before = await getContents();
    const after = await rename("models.json", '"Error"', "Problem");

    assert.deepEqual(getChanges(before, after), [
      'openapi.yaml:26 $ref: "models.json#/models/Problem"',
      'openapi.yaml:61 $ref: "models.json#/models/Problem"',
      'models.json:3 "Problem": {',
      'split.yaml:15 - $ref: "#/components/schemas/Problem"',
      "split.yaml:19 error: Problem"
    ]);
  });

  test("does not mix up components with the same name", async () => {
    const before = await getContents();
    const after = await rename("openapi.yaml", "    Error:", "Problem");

    assert.deepEqual(getChanges(before, after), [
      "openapi.yaml:60 Problem:",
      'models.json:10 "Message": { "$ref": "openapi.yaml#/components/schemas/Problem/properties/message" },'
    ]);
  });

  test("updates the names in a discriminator mapping", async () => {
    const before = await getContents();
    const after = await rename("openapi.yaml", "cat: Cat".slice(4), "123");

    assert.deepEqual(getChanges(before, after), [
      'openapi.yaml:36 - $ref: "#/components/schemas/123"',
      'openapi.yaml:41 cat: "123"',
      'openapi.yaml:43 "123":',
      'openapi.yaml:48 $ref: "#/components/schemas/123"'
    ]);
  });

  test("updates security requirements, but not examples", async () => {
    const before = await getContents();
    const after = await rename("openapi.yaml", "api_key: []", "token");

    assert.deepEqual(getChanges(before, after), [
      "openapi.yaml:6 - token: []",
      "openapi.yaml:11 - token: []",
      "openapi.yaml:29 token:"
    ]);
  });

  test("includes unsaved changes", async () => {
    const { document } = await openFixture("rename", "models.json");
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), "\n\n");
    await vscode.workspace.applyEdit(edit);

    const before = await getContents();
    const after = await rename("openapi.yaml", "    Dog:", "Hound");
    assert.match(getChanges(before, after).at(-1) ?? "", /^models\.json:8 /);
  });

  test("reports files that cannot be searched", async () => {
    const { document } = await openFixture("rename", "models.json");
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), "{ [");
    await vscode.workspace.applyEdit(edit);

    const skipped: string[] = [];
    const files = new RefRepository().search(
      fixtureUri("rename", "openapi.yaml"),
      new vscode.CancellationTokenSource().token,
      (uri) => skipped.push(path.basename(uri.path))
    );
    for await (const file of files) {
      assert.notEqual(file.uri.toString(), document.uri.toString());
    }
    assert.ok(skipped.includes("models.json"));
  });

  test("goes to components that are used by name", async () => {
    for (const [name, text, expected] of [
      ["openapi.yaml", "api_key: []", "openapi.yaml:29"],
      ["openapi.yaml", " Cat\n", "openapi.yaml:43"],
      ["split.yaml", " Error\n", "models.json:3"]
    ]) {
      const { document, position } = await find(name, text);
      const links = await vscode.commands.executeCommand<vscode.LocationLink[]>(
        "vscode.executeDefinitionProvider",
        document.uri,
        position
      );
      assert.deepEqual(
        links.map(
          ({ targetUri, targetRange }) =>
            `${path.basename(targetUri.path)}:${targetRange.start.line + 1}`
        ),
        [expected]
      );
    }
  });

  test("suggests the name of the component", async () => {
    const key = await prepare("openapi.yaml", "    Dog:");
    assert.equal(key.placeholder, "Dog");

    const ref = await prepare("openapi.yaml", '$ref: "models.json');
    assert.equal(ref.placeholder, "Error");
  });

  test("only renames components", async () => {
    for (const [name, text, message] of [
      ["openapi.yaml", "title", /Only components/],
      ["openapi.yaml", "get:", /Only components/],
      ["openapi.yaml", "        name: {", /Only components/],
      ["openapi.yaml", "#/components/schemas/Dog/", /Only components/],
      ["models.json", '"properties"', /Only components/],
      ["models.json", '"Unused"', /Nothing refers to 'Unused'/]
    ] as const) {
      await assert.rejects(prepare(name, text), message, text);
    }
  });

  test("rejects names that are invalid or in use", async () => {
    await assert.rejects(
      rename("openapi.yaml", "    Dog:", "Big Dog"),
      /can only contain/
    );
    await assert.rejects(
      rename("openapi.yaml", "    Dog:", "Cat"),
      /'Cat' already exists/
    );
  });
});
