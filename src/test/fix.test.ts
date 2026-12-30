import assert from "node:assert/strict";
import SwaggerParser from "@apidevtools/swagger-parser";
import YAML from "js-yaml";
import * as vscode from "vscode";
import { RefFixProvider } from "../navigation/ref.fix";
import { RefRepository } from "../navigation/ref.repository";
import {
  type ComponentKind,
  createStub,
  getKind,
  KIND_LABELS
} from "../navigation/ref.stub";
import { activateExtension, fixtureUri, openFixture, waitFor } from "./helpers";

suite("Create missing $ref target", () => {
  const SPEC = ["fix", "openapi.yaml"];

  suiteSetup(activateExtension);

  teardown(async () => {
    for (const document of vscode.workspace.textDocuments) {
      if (document.isDirty) {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand("workbench.action.files.revert");
      }
    }
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    try {
      await vscode.workspace.fs.delete(fixtureUri("fix", "new"), {
        recursive: true
      });
    } catch {
      // Only one test creates it
    }
  });

  const getFixes = async (document: vscode.TextDocument, text: string) => {
    const index = document.getText().indexOf(text);
    assert.notEqual(index, -1, `Missing ${text}`);
    const position = document.positionAt(index + 1);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      "vscode.executeCodeActionProvider",
      document.uri,
      new vscode.Range(position, position),
      vscode.CodeActionKind.QuickFix.value
    );
    return actions.filter(({ title }) => title.startsWith("Create "));
  };

  const apply = async (document: vscode.TextDocument, text: string) => {
    const [fix, ...others] = await getFixes(document, text);
    assert.ok(fix?.edit, `No fix for ${text}`);
    assert.equal(others.length, 0);
    assert.ok(await vscode.workspace.applyEdit(fix.edit));
    return fix.title;
  };

  const getRefErrors = (uri: vscode.Uri) =>
    vscode.languages
      .getDiagnostics(uri)
      .filter(({ source }) => source === "OpenAPI Validator");

  test("creates a component in the same file", async () => {
    const { document } = await openFixture(...SPEC);

    assert.equal(
      await apply(document, "#/components/schemas/Pet"),
      "Create schema 'Pet'"
    );
    assert.match(
      document.getText(),
      /schemas\/Valid" }\n {4}Pet:\n {6}type: object\n\n {2}# Not a schema\n/
    );
    assert.deepEqual(await getFixes(document, "#/components/schemas/Pet"), []);
  });

  test("creates the section of a component", async () => {
    const { document } = await openFixture(...SPEC);

    assert.equal(
      await apply(document, "#/components/parameters/Limit"),
      "Create parameter 'Limit'"
    );
    assert.ok(
      document.getText().endsWith(`  headers: {}
  parameters:
    Limit:
      name: Limit
      in: query
      schema:
        type: string
`)
    );
  });

  test("creates a component in another file", async () => {
    const { document } = await openFixture(...SPEC);

    assert.equal(
      await apply(document, "common.json#/NotFound"),
      "Create response 'NotFound' in 'fix/common.json'"
    );
    const common = await vscode.workspace.openTextDocument(
      fixtureUri("fix", "common.json")
    );
    assert.equal(
      common.getText(),
      `{
  "Known": {
    "description": "Known"
  },
  "NotFound": {
    "description": "NotFound"
  }
}
`
    );
  });

  test("creates a file, and removes the error", async () => {
    const editor = await openFixture(...SPEC);
    const { document } = editor;
    const isReported = () =>
      getRefErrors(document.uri).some(({ message }) =>
        message.includes("models.yaml")
      );
    await waitFor(isReported, "the error");

    // The command that is used by the tests does not return the diagnostics
    const diagnostics = getRefErrors(document.uri);
    const { range } = diagnostics.find(({ message }) =>
      message.includes("models.yaml")
    ) as vscode.Diagnostic;
    const [fix] = await new RefFixProvider(
      new RefRepository()
    ).provideCodeActions(document, range, {
      diagnostics,
      only: undefined,
      triggerKind: vscode.CodeActionTriggerKind.Invoke
    });
    assert.deepEqual(
      fix.diagnostics?.map(({ range }) => document.getText(range)),
      ["new/models.yaml#/Model"]
    );
    assert.equal(fix.title, "Create file 'fix/new/models.yaml'");

    // Apply it like a user does
    editor.selection = new vscode.Selection(range.start, range.start);
    await vscode.commands.executeCommand("editor.action.codeAction", {
      kind: vscode.CodeActionKind.QuickFix.value,
      apply: "first"
    });
    await waitFor(() => !isReported(), "the error to disappear");

    const content = await vscode.workspace.fs.readFile(
      fixtureUri("fix", "new", "models.yaml")
    );
    assert.equal(new TextDecoder().decode(content), "Model:\n  type: object\n");
    assert.ok(!document.isDirty);
  });

  test("has no fix for other $refs", async () => {
    const { document } = await openFixture(...SPEC);

    for (const text of [
      "#/components/schema/Typo",
      "#/components/schemas/Valid/properties/none",
      "https://example.com",
      '#/components/schemas/Valid"',
      "common.json#/Known",
      "title"
    ]) {
      assert.deepEqual(await getFixes(document, text), [], text);
    }
  });

  test("creates valid components of every kind", async () => {
    for (const isSwagger of [false, true]) {
      const kinds = Object.keys(KIND_LABELS).filter(
        (kind) => kind !== "links"
      ) as ComponentKind[];
      const section = (kind: ComponentKind) => ({
        Name: createStub(kind, "Name", isSwagger)
      });
      const info = { title: "t", version: "1" };
      const api = isSwagger
        ? {
            swagger: "2.0",
            info,
            paths: {},
            definitions: section("schemas"),
            parameters: section("parameters"),
            responses: section("responses"),
            securityDefinitions: section("securitySchemes")
          }
        : {
            openapi: "3.1.0",
            info,
            paths: {},
            components: Object.fromEntries(
              kinds.map((kind) => [kind, section(kind)])
            )
          };
      await SwaggerParser.validate(
        YAML.load(YAML.dump(api)) as Parameters<
          typeof SwaggerParser.validate
        >[0]
      );
    }
  });

  test("finds the kind of a target", () => {
    const response = "/paths/~1a/get/responses/200";
    for (const [target, source, kind] of [
      ["/components/headers/A", `${response}/$ref`, "headers"],
      ["/definitions/A", `${response}/$ref`, "schemas"],
      ["/A", `${response}/$ref`, "responses"],
      ["/models/A", `${response}/content/a~1b/schema/$ref`, "schemas"],
      ["/A", "/paths/~1a/get/parameters/0/$ref", "parameters"],
      ["/A", "/paths/~1a/get/requestBody/$ref", "requestBodies"],
      ["", "/paths/~1a/$ref", "pathItems"],
      ["/A", "/components/schemas/B/allOf/0/$ref", "schemas"]
    ]) {
      assert.equal(getKind(target, source), kind, `${target} ${source}`);
    }
  });
});
