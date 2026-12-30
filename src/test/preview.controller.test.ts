import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { io, type Socket } from "socket.io-client";
import * as vscode from "vscode";
import { PreviewController } from "../preview/preview.controller";
import { activateExtension, fixtureUri, openFixture, waitFor } from "./helpers";

interface Spec {
  info: { title: string };
}

suite("preview controller", () => {
  let controller: PreviewController;
  let disposables: vscode.Disposable[];
  let sockets: Socket[];

  // Connects like the preview page does and collects the specs it receives
  const connect = async (url: vscode.Uri) => {
    const socket = io(`http://${url.authority}`, {
      transports: ["websocket"],
      forceNew: true
    });
    sockets.push(socket);

    const titles: string[] = [];
    socket.on("UPDATE", (spec: Spec) => titles.push(spec.info.title));

    const options = await new Promise((resolve, reject) => {
      socket.on("connect_error", reject);
      socket.emit(
        "INITIALIZE",
        { fileHash: url.path.slice(1) },
        (spec: Spec, options: unknown) => {
          titles.push(spec.info.title);
          resolve(options);
        }
      );
    });

    return { titles, options };
  };

  const replaceText = async (
    editor: vscode.TextEditor,
    search: string,
    replacement: string
  ) => {
    const start = editor.document.getText().indexOf(search);
    assert.notEqual(start, -1);
    await editor.edit((builder) =>
      builder.replace(
        new vscode.Range(
          editor.document.positionAt(start),
          editor.document.positionAt(start + search.length)
        ),
        replacement
      )
    );
  };

  setup(async () => {
    const { extensionPath } = await activateExtension();
    disposables = [];
    sockets = [];
    controller = new PreviewController({
      extensionPath,
      subscriptions: disposables
    } as unknown as vscode.ExtensionContext);
  });

  teardown(async () => {
    for (const socket of sockets) {
      socket.disconnect();
    }
    vscode.Disposable.from(...disposables).dispose();
    await vscode.commands.executeCommand(
      "workbench.action.revertAndCloseActiveEditor"
    );
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  test("updates while typing, without saving", async () => {
    const editor = await openFixture("v1", "openapi.yaml");
    const { uri } = editor.document;
    const { titles } = await connect(await controller.serve(uri));
    disposables.push(controller.watch(uri));
    assert.deepEqual(titles, ["Users API v1"]);

    await replaceText(editor, "Users API v1", "Edited");
    await waitFor(() => titles.includes("Edited"), "the edited spec");
    assert.ok(editor.document.isDirty);
  });

  test("keeps the last valid version while the file is invalid", async () => {
    const editor = await openFixture("v1", "openapi.yaml");
    const { uri } = editor.document;
    const { titles } = await connect(await controller.serve(uri));
    disposables.push(controller.watch(uri));

    await replaceText(editor, "title: Users API v1", 'title: "Broken');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.deepEqual(titles, ["Users API v1"]);

    await replaceText(editor, 'title: "Broken', "title: Repaired");
    await waitFor(() => titles.includes("Repaired"), "the repaired spec");
  });

  test("updates when a file that is not open changes on disk", async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "openapify-"));
    const file = path.join(folder, "openapi.json");
    const write = (title: string) =>
      fs.writeFile(
        file,
        JSON.stringify({
          openapi: "3.0.3",
          info: { title, version: "1" },
          paths: {}
        })
      );

    try {
      await write("Before");
      const uri = vscode.Uri.file(file);
      const { titles } = await connect(await controller.serve(uri));
      disposables.push(controller.watch(uri));

      // The watcher starts asynchronously, so write until it notices
      await waitFor(async () => {
        await write("After");
        await new Promise((resolve) => setTimeout(resolve, 500));
        return titles.includes("After");
      }, "the changed file");
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  });

  test("does not mix up files with the same name", async () => {
    const first = await controller.serve(fixtureUri("v1", "openapi.yaml"));
    const second = await controller.serve(fixtureUri("v2", "openapi.yaml"));

    assert.deepEqual((await connect(first)).titles, ["Users API v1"]);
    assert.deepEqual((await connect(second)).titles, ["Users API v2"]);
  });

  test("passes the settings to the preview", async () => {
    const url = await controller.serve(fixtureUri("swagger.json"));
    assert.deepEqual((await connect(url)).options, {
      docExpansion: "list",
      filter: false,
      persistAuthorization: false
    });

    const config = vscode.workspace.getConfiguration(
      "vscode-openapify.preview"
    );
    try {
      await config.update(
        "docExpansion",
        "full",
        vscode.ConfigurationTarget.Global
      );
      const { options } = await connect(url);
      assert.equal((options as { docExpansion: string }).docExpansion, "full");
    } finally {
      await config.update(
        "docExpansion",
        undefined,
        vscode.ConfigurationTarget.Global
      );
    }
  });

  test("explains why a file cannot be previewed", async () => {
    await assert.rejects(
      controller.serve(fixtureUri("not-a-spec.yaml")),
      /Failed to load not-a-spec\.yaml: .+/
    );
  });
});
