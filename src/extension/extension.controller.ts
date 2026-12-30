import * as vscode from "vscode";
import { Logger } from "../logger";
import {
  createSchema,
  getSchemaName,
  type SchemaName
} from "./schema.provider";

export class ExtensionController {
  public async loadRedhatExtension() {
    const extensionId = "redhat.vscode-yaml";
    const extension = vscode.extensions.getExtension(extensionId);

    if (!extension) {
      await vscode.commands.executeCommand(
        "workbench.extensions.installExtension",
        extensionId
      );
      Logger.info(`Extension ${extensionId} installed.`);
    } else {
      Logger.info(`Extension ${extensionId} is already installed.`);

      if (!extension.isActive) {
        await extension.activate();
        Logger.info(`Extension ${extensionId} activated.`);
      }

      try {
        const extensionContributorId = "openapiviewer";
        extension.exports.registerContributor(
          extensionContributorId,
          (uri: string) => {
            const document = vscode.workspace.textDocuments.find(
              (document) => document.uri.toString() === uri.toString()
            );
            const name = document && getSchemaName(document.getText());

            return name ? `${extensionContributorId}:${name}` : null;
          },
          (uri: string) => {
            const name = uri.slice(extensionContributorId.length + 1);

            return JSON.stringify(createSchema(name as SchemaName));
          }
        );
      } catch (error) {
        Logger.error(`Failed to activate extension ${extensionId}: ${error}`);
      }
    }
  }
}
