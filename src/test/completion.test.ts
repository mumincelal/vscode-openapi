import assert from "node:assert/strict";
import * as vscode from "vscode";
import { activateExtension, openFixture, waitFor } from "./helpers";

suite("$ref completion", () => {
  const SPEC = ["complete", "openapi.yaml"];
  const PARTS = ["complete", "parts", "all of it.yaml"];

  suiteSetup(activateExtension);

  teardown(async () => {
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  // Replaces a text, and puts the cursor at the "|" in the new text
  const write = async (
    editor: vscode.TextEditor,
    text: string,
    replacement: string
  ) => {
    const { document } = editor;
    const start = document.getText().indexOf(text);
    assert.notEqual(start, -1, `Missing ${text}`);
    await editor.edit((builder) =>
      builder.replace(
        new vscode.Range(
          document.positionAt(start),
          document.positionAt(start + text.length)
        ),
        replacement.replace("|", "")
      )
    );
    const position = document.positionAt(start + replacement.indexOf("|"));
    editor.selection = new vscode.Selection(position, position);
    return position;
  };

  const getItems = async (
    { document }: vscode.TextEditor,
    position: vscode.Position
  ) => {
    const { items } =
      await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        document.uri,
        position,
        undefined,
        100
      );
    return items.filter(
      ({ kind }) => kind === vscode.CompletionItemKind.Reference
    );
  };

  // Only the suggestions from the folder of the fixture
  const getSuggestions = async (
    segments: string[],
    text: string,
    replacement: string
  ) => {
    const editor = await openFixture(...segments);
    const position = await write(editor, text, replacement);
    const items = await getItems(editor, position);
    return items
      .map(({ insertText }) => String(insertText))
      .filter((item) => !/^["']?(\.\/)?(\.\.\/)+(?!complete)[a-z]/.test(item))
      .filter((item) => !item.includes("openapi.yaml#") || segments !== SPEC);
  };

  test("suggests components of the right kind", async () => {
    assert.deepEqual(await getSuggestions(SPEC, "PARAMETER", "|"), [
      "#/components/parameters/Limit",
      "parts/all%20of%20it.yaml#/Page"
    ]);
    assert.deepEqual(await getSuggestions(SPEC, "SCHEMA", "|"), [
      "#/components/schemas/Pet",
      "#/components/schemas/Alias",
      "parts/all%20of%20it.yaml#/Owner",
      "parts/models.json#/models/Shop",
      "parts/single.yaml"
    ]);
  });

  test("adds quotes if there are none", async () => {
    for (const typed of ["|", "#/|", "#/comp|"]) {
      const [item] = await getSuggestions(SPEC, "RESPONSE", typed);
      assert.equal(item, '"#/components/responses/NotFound"', typed);
      await vscode.commands.executeCommand("workbench.action.files.revert");
    }
  });

  test("only suggests the file that is in the text", async () => {
    assert.deepEqual(await getSuggestions(SPEC, "SCHEMA", "#/|"), [
      "#/components/schemas/Pet",
      "#/components/schemas/Alias"
    ]);
    await vscode.commands.executeCommand("workbench.action.files.revert");
    // Everything that is possible, since the file was chosen
    assert.deepEqual(
      await getSuggestions(SPEC, "SCHEMA", "./parts/models.json#|"),
      ["./parts/models.json#/models/Shop", "./parts/models.json#/models/Odd"]
    );
  });

  test("keeps the style of relative paths", async () => {
    const items = await getSuggestions(SPEC, "SCHEMA", "./|");
    assert.ok(items.includes("./parts/single.yaml"), items.join());
  });

  test("does not suggest the component that is written", async () => {
    assert.deepEqual(await getSuggestions(SPEC, "ALIAS", "#|"), [
      "#/components/schemas/Pet"
    ]);
    await vscode.commands.executeCommand("workbench.action.files.revert");
    assert.deepEqual(await getSuggestions(SPEC, "NESTED", "#|"), [
      "#/components/schemas/Pet",
      "#/components/schemas/Alias"
    ]);
  });

  test("works in files without a spec", async () => {
    const items = await getSuggestions(PARTS, "OWNED", "|");
    assert.deepEqual(items.slice(0, 3), [
      "#/Owner",
      "models.json#/models/Shop",
      "single.yaml"
    ]);

    const { document, selection } = await openFixture(...PARTS);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      document.uri,
      selection.active
    );
    const details = list.items.map(({ detail = "" }) => detail);
    assert.ok(details.includes("../openapi.yaml#/components/schemas/Pet"));
    assert.ok(!details.some((detail) => detail.includes("package.json")));
  });

  test("works in incomplete JSON", async () => {
    const editor = await openFixture("complete", "parts", "models.json");
    const position = await write(
      editor,
      '{ "a": 1 }',
      '{ "x": { "$ref": | } }'
    );
    const items = await getItems(editor, position);
    assert.ok(
      items.some(({ insertText }) => insertText === '"#/models/Shop"'),
      items.map(({ insertText }) => insertText).join()
    );
  });

  test("shows the component", async () => {
    const editor = await openFixture(...SPEC);
    const position = await write(editor, "SCHEMA", "|");
    const items = await getItems(editor, position);
    const pet = items.find(({ detail }) => detail?.endsWith("schemas/Pet"));
    const documentation = pet?.documentation as vscode.MarkdownString;
    assert.match(documentation.value, /```yaml\ntype: object/);
  });

  test("has no suggestions elsewhere", async () => {
    const editor = await openFixture(...SPEC);
    for (const [text, offset] of [
      ["title: Comp", 7],
      ["$ref: RESPONSE", 2],
      ["$ref: RESPONSE", 5]
    ] as const) {
      const index = editor.document.getText().indexOf(text);
      assert.deepEqual(
        await getItems(editor, editor.document.positionAt(index + offset)),
        [],
        text
      );
    }
  });

  test("completes while typing", async () => {
    const editor = await openFixture(...SPEC);
    await write(editor, "$ref: RESPONSE", "$ref: |");
    await vscode.commands.executeCommand("type", { text: '"' });
    // Wait for the list, then narrow it down and accept
    await new Promise((resolve) => setTimeout(resolve, 1500));
    for (const text of "NotF") {
      await vscode.commands.executeCommand("type", { text });
    }
    await waitFor(
      async () => {
        await vscode.commands.executeCommand("acceptSelectedSuggestion");
        return editor.document
          .getText()
          .includes('$ref: "#/components/responses/NotFound"\ncomponents:');
      },
      `the suggestion in ${editor.document.lineAt(editor.selection.active).text}`
    );
  });
});
