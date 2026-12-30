import * as vscode from "vscode";
import { RefCompletionProvider } from "./ref.completion";
import { RefFixProvider } from "./ref.fix";
import { RefProvider } from "./ref.provider";
import { RefRenameProvider } from "./ref.rename";
import { RefRepository } from "./ref.repository";

// Not limited to OpenAPI/Swagger files, because specs can be split into files
// that only contain components
const SELECTOR: vscode.DocumentSelector = [
  { scheme: "file", language: "json" },
  { scheme: "file", language: "yaml" }
];

/**
 * Registers the navigation between $refs and their targets.
 */
export class NavigationController {
  constructor(context: vscode.ExtensionContext) {
    const repository = new RefRepository();
    const provider = new RefProvider(repository);

    context.subscriptions.push(
      vscode.languages.registerDefinitionProvider(SELECTOR, provider),
      vscode.languages.registerHoverProvider(SELECTOR, provider),
      vscode.languages.registerReferenceProvider(SELECTOR, provider),
      vscode.languages.registerRenameProvider(
        SELECTOR,
        new RefRenameProvider(repository)
      ),
      vscode.languages.registerCompletionItemProvider(
        SELECTOR,
        new RefCompletionProvider(repository),
        ...RefCompletionProvider.TRIGGERS
      ),
      vscode.languages.registerCodeActionsProvider(
        SELECTOR,
        new RefFixProvider(repository),
        { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
      )
    );
  }
}
