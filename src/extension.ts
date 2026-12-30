/**
 * The module 'vscode' contains the VS Code extensibility API
 * Import the module and reference it with the alias vscode in your code below
 */
import * as vscode from "vscode";
import type { Command } from "./base/base.command";
import { SpecContextController } from "./context/spec-context.controller";
import { ExtensionController } from "./extension/extension.controller";
import { NavigationController } from "./navigation/navigation.controller";
import {
  PreviewCommand,
  PreviewInBrowserCommand
} from "./preview/preview.command";
import { PreviewController } from "./preview/preview.controller";
import { TreeViewController } from "./treeview/treeview.controller";
import { ValidationController } from "./validation/validation.controller";

/**
 * This method is called when your extension is activated.
 * Your extension is activated the very first time the command is executed.
 *
 * @param context - The extension context that provides access to the extension's state and lifecycle.
 */
export function activate(context: vscode.ExtensionContext): void {
  new ExtensionController().loadRedhatExtension();

  // Initialize preview functionality
  const previewController = new PreviewController(context);
  registerCommand(context, new PreviewCommand(previewController), "preview");
  registerCommand(
    context,
    new PreviewInBrowserCommand(previewController),
    "previewInBrowser"
  );

  // Track OpenAPI/Swagger files for menus and keybindings
  new SpecContextController(context);

  // Initialize validation for OpenAPI/Swagger files
  new ValidationController(context);

  // Initialize navigation between $refs
  new NavigationController(context);

  // Initialize tree view for OpenAPI/Swagger files
  new TreeViewController(context);
}

/**
 * Registers a command with the given context and command name.
 * The command will execute the provided command's execute method and handle errors.
 *
 * @param context - The extension context to register the command with.
 * @param command - The command to register.
 * @param commandName - The name of the command to register.
 */
const registerCommand = (
  context: vscode.ExtensionContext,
  command: Command,
  commandName: string
) => {
  const proxy = (...args: never[]) =>
    command.execute(...args).catch(handleError);

  const disposable = vscode.commands.registerCommand(
    `vscode-openapify.${commandName}`,
    proxy
  );

  context.subscriptions.push(disposable);
};

/**
 * Handles errors by displaying an error message in the VS Code window.
 * If the error has a message, it will be shown to the user.
 *
 * @param error - The error to handle.
 * @returns The error that was passed in.
 */
const handleError = (error: Error) => {
  if (error?.message) {
    vscode.window.showErrorMessage(error.message);
  }

  return error;
};

/**
 * This method is called when your extension is deactivated.
 * It can be used to clean up resources or connections.
 */
export function deactivate(): void {
  // Clean up any resources or connections
}
