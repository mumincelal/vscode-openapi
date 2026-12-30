import assert from "node:assert/strict";
import * as vscode from "vscode";
import { isSpecDocument } from "../utils/document.util";
import { activateExtension, fixtureUri, openFixture, waitFor } from "./helpers";

suite("extension", () => {
  suiteSetup(activateExtension);

  teardown(() =>
    vscode.commands.executeCommand("workbench.action.closeAllEditors")
  );

  test("registers every contributed command", async () => {
    const extension = await activateExtension();
    const commands = await vscode.commands.getCommands(true);

    for (const { command } of extension.packageJSON.contributes.commands) {
      assert.ok(commands.includes(command), `${command} is not registered`);
    }
  });

  for (const segments of [["v1", "openapi.yaml"], ["swagger.json"]]) {
    test(`previews the active editor: ${segments.join("/")}`, async () => {
      await openFixture(...segments);
      await vscode.commands.executeCommand("vscode-openapify.preview");

      await waitFor(
        () =>
          vscode.window.tabGroups.all
            .flatMap((group) => group.tabs)
            .some(
              ({ input }) =>
                input instanceof vscode.TabInputWebview &&
                input.viewType.endsWith("previewPanel")
            ),
        "the preview panel"
      );
    });
  }

  test("validates files unless disabled in the settings", async () => {
    const uri = fixtureUri("invalid.yaml");
    const getErrors = () =>
      vscode.languages
        .getDiagnostics(uri)
        .filter(({ source }) => source === "OpenAPI Validator");
    const config = vscode.workspace.getConfiguration(
      "vscode-openapify.validation"
    );

    await openFixture("invalid.yaml");
    await waitFor(() => getErrors().length > 0, "the validation error");

    try {
      await config.update("enabled", false, vscode.ConfigurationTarget.Global);
      await waitFor(() => getErrors().length === 0, "the error to disappear");
    } finally {
      await config.update(
        "enabled",
        undefined,
        vscode.ConfigurationTarget.Global
      );
    }
    await waitFor(() => getErrors().length > 0, "the error to come back");
  });

  test("recognizes OpenAPI and Swagger files", async () => {
    const isSpec = async (content: string, language: string) => {
      const document = await vscode.workspace.openTextDocument({
        content,
        language
      });
      // Untitled documents are never specs, so only the content is checked here
      return isSpecDocument({
        uri: fixtureUri("any"),
        languageId: document.languageId,
        getText: () => document.getText()
      } as vscode.TextDocument);
    };

    assert.ok(await isSpec("info: {}\nopenapi: 3.0.3\n", "yaml"));
    assert.ok(await isSpec('{"openapi":"3.0.3","info":{}}', "json"));
    assert.ok(await isSpec('{\n  "swagger": "2.0"\n}', "json"));
    assert.ok(await isSpec("openapi: 3.0.3\ninfo: {", "yaml"));
    assert.equal(await isSpec("name: openapi\n", "yaml"), false);
    assert.equal(await isSpec("openapi: 3.0.3\n", "markdown"), false);
  });
});
