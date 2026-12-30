import * as vscode from "vscode";
import { isSpecDocument } from "../utils/document.util";

const CONTEXT_KEY = "vscode-openapify.specs";
const UPDATE_DELAY = 300;

/**
 * Keeps the list of open OpenAPI/Swagger files in a context key, so menus and
 * keybindings can be limited to them with `resource in <key>`.
 */
export class SpecContextController {
  private timeout: ReturnType<typeof setTimeout> | undefined;

  constructor(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument(() => this.update()),
      vscode.workspace.onDidCloseTextDocument(() => this.update()),
      vscode.workspace.onDidChangeTextDocument(() => {
        clearTimeout(this.timeout);
        this.timeout = setTimeout(() => this.update(), UPDATE_DELAY);
      }),
      { dispose: () => clearTimeout(this.timeout) }
    );

    this.update();
  }

  private update(): void {
    const specs = vscode.workspace.textDocuments
      .filter(isSpecDocument)
      .map((document) => document.uri.toString());

    vscode.commands.executeCommand("setContext", CONTEXT_KEY, specs);
  }
}
