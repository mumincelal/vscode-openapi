import fs from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import { BaseController } from "../base/base.controller";
import { getPreviewOptions, getPreviewPort } from "../config";
import { Logger } from "../logger";
import { hashString } from "../utils/hash.util";
import { parseDocumentContent, parseFileContent } from "../utils/parser.util";
import { PreviewServer } from "./preview.server";

const UPDATE_DELAY = 300;

export class PreviewController extends BaseController {
  private readonly previewServer: PreviewServer;
  private readonly browserPreviews = new Set<string>();

  constructor(protected context: vscode.ExtensionContext) {
    super(context);
    this.previewServer = new PreviewServer(
      "localhost",
      getPreviewPort(),
      getPreviewOptions
    );
    context.subscriptions.push({ dispose: () => this.previewServer.stop() });
  }

  /**
   * Opens a preview next to the editor.
   * @param uri - The file to preview. Defaults to the active editor.
   */
  async execute(uri?: vscode.Uri): Promise<void> {
    const source = uri ?? vscode.window.activeTextEditor?.document.uri;

    if (!source) {
      return;
    }

    const previewUrl = await this.serve(source);
    const inlinePreview = new InlinePreview(
      previewUrl.toString(),
      source.fsPath
    );
    inlinePreview.disposable = vscode.Disposable.from(
      inlinePreview.disposable,
      this.watch(source)
    );
  }

  /**
   * Opens a preview in the default browser.
   * @param uri - The file to preview. Defaults to the active editor.
   */
  async openInBrowser(uri?: vscode.Uri): Promise<void> {
    const source = uri ?? vscode.window.activeTextEditor?.document.uri;

    if (!source) {
      return;
    }

    const previewUrl = await this.serve(source);

    // The browser does not tell when a tab is closed, so each file is watched
    // once until the extension is deactivated.
    const key = source.toString();
    if (!this.browserPreviews.has(key)) {
      this.browserPreviews.add(key);
      this.context.subscriptions.push(this.watch(source));
    }

    await vscode.env.openExternal(previewUrl);
  }

  /**
   * Makes a file available on the preview server.
   * @param uri - The file to serve.
   * @returns The URL of the preview.
   */
  async serve(uri: vscode.Uri): Promise<vscode.Uri> {
    await this.previewServer.initialize(this.context.extensionPath);
    await this.update(uri);

    return vscode.env.asExternalUri(
      vscode.Uri.parse(this.previewServer.getUrl(this.getHash(uri)))
    );
  }

  /**
   * Updates the preview whenever the file changes, in the editor or on disk.
   * @param uri - The file to watch.
   * @returns A disposable that stops watching.
   */
  watch(uri: vscode.Uri): vscode.Disposable {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const scheduleUpdate = () => {
      clearTimeout(timeout);
      timeout = setTimeout(async () => {
        try {
          await this.update(uri);
        } catch (error) {
          // Expected while typing; the last valid version stays visible.
          Logger.warn(
            `Preview not updated: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }, UPDATE_DELAY);
    };

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        vscode.Uri.file(path.dirname(uri.fsPath)),
        path.basename(uri.fsPath)
      )
    );

    return vscode.Disposable.from(
      watcher,
      watcher.onDidChange(scheduleUpdate),
      watcher.onDidCreate(scheduleUpdate),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() === uri.toString()) {
          scheduleUpdate();
        }
      }),
      { dispose: () => clearTimeout(timeout) }
    );
  }

  private async update(uri: vscode.Uri): Promise<void> {
    const content = await this.readSpec(uri);
    await this.previewServer.update(uri.fsPath, this.getHash(uri), content);
  }

  /**
   * Reads a file, preferring the unsaved content of its editor over the disk.
   */
  private async readSpec(uri: vscode.Uri) {
    const document = vscode.workspace.textDocuments.find(
      (document) => document.uri.toString() === uri.toString()
    );

    if (document) {
      return parseDocumentContent(document.getText(), document.languageId);
    }

    return parseFileContent(
      await fs.readFile(uri.fsPath, "utf-8"),
      path.extname(uri.fsPath)
    );
  }

  private getHash(uri: vscode.Uri): string {
    return hashString(uri.fsPath.toLowerCase());
  }
}

class InlinePreview {
  disposable: vscode.Disposable;

  constructor(
    private previewUrl: string,
    private filePath: string
  ) {
    const previewPanel = vscode.window.createWebviewPanel(
      "previewPanel",
      `OpenApi/Swagger Preview - ${path.basename(this.filePath)}`,
      vscode.ViewColumn.Two,
      {
        enableScripts: true,
        retainContextWhenHidden: true
      }
    );

    previewPanel.webview.html = this.getHtml();

    previewPanel.onDidDispose(() => {
      Logger.info(`Preview closed for file: ${this.filePath}`);
      this.disposable.dispose();
    });
    this.disposable = vscode.Disposable.from(previewPanel);
  }

  private getHtml(): string {
    return `
      <html lang="en">
        <body>
          <div style="position:fixed;height:100%;width:100%;">
            <iframe src="${this.previewUrl}" frameborder="0" style="width:100%;height:100%;"></iframe>
          </div>
        </body>
      </html>
    `;
  }
}
