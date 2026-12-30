import type * as vscode from "vscode";
import { BaseCommand } from "../base/base.command";
import type { PreviewController } from "./preview.controller";

export class PreviewCommand extends BaseCommand<PreviewController> {
  constructor(controller: PreviewController) {
    super(controller);
  }
}

export class PreviewInBrowserCommand extends BaseCommand<PreviewController> {
  constructor(controller: PreviewController) {
    super(controller);
  }

  execute(uri?: vscode.Uri): Promise<void> {
    return this.controller.openInBrowser(uri);
  }
}
