import assert from "node:assert/strict";
import * as vscode from "vscode";
import { parseRef } from "../navigation/ref.file";
import { activateExtension, fixtureUri, openFixture } from "./helpers";

suite("$ref navigation", () => {
  const SPEC = ["refs", "openapi.yaml"];
  const PET = ["refs", "my schemas", "pet.yaml"];
  const COMMON = ["refs", "common.json"];

  suiteSetup(activateExtension);

  teardown(async () => {
    await vscode.commands.executeCommand(
      "workbench.action.revertAndCloseActiveEditor"
    );
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  // Finds the position of a text, a few characters into it
  const find = (document: vscode.TextDocument, text: string, offset = 3) => {
    const index = document.getText().indexOf(text);
    assert.notEqual(index, -1, `Missing ${text}`);
    return document.positionAt(index + offset);
  };

  // Formats a location as "file:line text of the line", with a 1-based line
  const describe = async (uri: vscode.Uri, range: vscode.Range) => {
    const document = await vscode.workspace.openTextDocument(uri);
    const { line } = range.start;
    const name = uri.path.slice(fixtureUri("refs").path.length + 1);
    return `${name}:${line + 1} ${document.lineAt(line).text.trim()}`;
  };

  const getDefinitions = async (
    document: vscode.TextDocument,
    position: vscode.Position
  ) => {
    const links = await vscode.commands.executeCommand<vscode.LocationLink[]>(
      "vscode.executeDefinitionProvider",
      document.uri,
      position
    );
    return Promise.all(
      links.map(({ targetUri, targetRange }) =>
        describe(targetUri, targetRange)
      )
    );
  };

  const getReferences = async (
    document: vscode.TextDocument,
    position: vscode.Position
  ) => {
    const locations = await vscode.commands.executeCommand<vscode.Location[]>(
      "vscode.executeReferenceProvider",
      document.uri,
      position
    );
    const references = await Promise.all(
      locations.map(({ uri, range }) => describe(uri, range))
    );
    return references.sort();
  };

  const getHover = async (
    document: vscode.TextDocument,
    position: vscode.Position
  ) => {
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      document.uri,
      position
    );
    return hovers
      .flatMap(({ contents }) => contents)
      .map((content) => (content as vscode.MarkdownString).value)
      .join("\n");
  };

  test("goes to a definition in the same file", async () => {
    const { document } = await openFixture(...SPEC);

    assert.deepEqual(
      await getDefinitions(
        document,
        find(document, "#/components/schemas/Pet")
      ),
      ["openapi.yaml:22 Pet:"]
    );
  });

  test("goes to a definition from the $ref key", async () => {
    const { document } = await openFixture(...SPEC);

    assert.deepEqual(
      await getDefinitions(document, find(document, '$ref: "./my', 1)),
      ["my schemas/pet.yaml:2 Pet:"]
    );
  });

  test("goes to definitions in other files, in YAML and JSON", async () => {
    const { document } = await openFixture(...SPEC);
    assert.deepEqual(
      await getDefinitions(document, find(document, "./common.json")),
      ['common.json:2 "Error": {']
    );

    const pet = await openFixture(...PET);
    assert.deepEqual(
      await getDefinitions(pet.document, find(pet.document, "../common.json")),
      ['common.json:2 "Error": {']
    );

    const common = await openFixture(...COMMON);
    assert.deepEqual(
      await getDefinitions(common.document, find(common.document, "#/Error")),
      ['common.json:2 "Error": {']
    );
  });

  test("decodes pointers and passes through other $refs", async () => {
    const { document } = await openFixture(...SPEC);

    assert.deepEqual(
      await getDefinitions(document, find(document, "#/paths/~1pets")),
      ["openapi.yaml:7 get:"]
    );
    assert.deepEqual(
      await getDefinitions(
        document,
        find(document, "#/components/schemas/Direct")
      ),
      ["openapi.yaml:33 id:"]
    );
  });

  test("has no definition for broken and remote $refs", async () => {
    const { document } = await openFixture(...SPEC);

    for (const text of ["#/components/schemas/Nope", "https://example.com"]) {
      assert.deepEqual(
        await getDefinitions(document, find(document, text)),
        []
      );
    }
    assert.deepEqual(
      await getDefinitions(document, find(document, "title")),
      []
    );
  });

  test("shows the target on hover", async () => {
    const { document } = await openFixture(...SPEC);

    const pet = await getHover(document, find(document, "./my%20schemas"));
    assert.match(pet, /pet\.yaml/);
    assert.match(pet, /```yaml\ntype: object\nproperties:/);

    const error = await getHover(document, find(document, "./common.json"));
    assert.match(error, /```json\n\{\n {2}"type": "object"/);
  });

  test("finds references in every file, from a $ref or a key", async () => {
    const expected = [
      'common.json:2 "Error": {',
      'common.json:5 "cause": { "$ref": "#/Error" }',
      'my schemas/pet.yaml:8 $ref: "../common.json#/Error"',
      'openapi.yaml:19 schema: { $ref: "./common.json#/Error" }'
    ];
    const { document } = await openFixture(...SPEC);
    assert.deepEqual(
      await getReferences(document, find(document, "./common.json")),
      expected
    );

    const common = await openFixture(...COMMON);
    assert.deepEqual(
      await getReferences(common.document, find(common.document, '"Error"')),
      expected
    );
  });

  test("does not mix up targets with the same name", async () => {
    const { document } = await openFixture(...SPEC);

    assert.deepEqual(
      await getReferences(document, find(document, "    Pet:", 5)),
      [
        'openapi.yaml:14 $ref: "#/components/schemas/Pet"',
        "openapi.yaml:22 Pet:"
      ]
    );
  });

  test("has no references for unused nodes", async () => {
    const { document } = await openFixture(...SPEC);

    assert.deepEqual(
      await getReferences(document, find(document, "title")),
      []
    );
  });

  test("uses unsaved changes", async () => {
    const pet = await openFixture(...PET);
    await pet.edit((builder) =>
      builder.insert(new vscode.Position(0, 0), "# one\n# two\n")
    );
    const { document } = await openFixture(...SPEC);

    try {
      assert.deepEqual(
        await getDefinitions(document, find(document, "./my%20schemas")),
        ["my schemas/pet.yaml:4 Pet:"]
      );
    } finally {
      await vscode.window.showTextDocument(pet.document);
      await vscode.commands.executeCommand("workbench.action.files.revert");
    }
  });

  test("resolves the forms of a $ref", () => {
    const source = vscode.Uri.file("/api/openapi.yaml");
    const parse = (text: string) => {
      const target = parseRef(source, text);
      return target && [target.uri.path, target.pointer];
    };

    assert.deepEqual(parse("#/a/b"), ["/api/openapi.yaml", "/a/b"]);
    assert.deepEqual(parse("#/"), ["/api/openapi.yaml", ""]);
    assert.deepEqual(parse("b.yaml"), ["/api/b.yaml", ""]);
    assert.deepEqual(parse("../x/b.yaml#/a"), ["/x/b.yaml", "/a"]);
    assert.deepEqual(parse("/x/b.yaml#/a"), ["/x/b.yaml", "/a"]);
    assert.equal(parse("https://example.com/b.yaml#/a"), undefined);
    assert.equal(parse("#anchor"), undefined);
  });
});
