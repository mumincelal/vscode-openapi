import * as vscode from "vscode";

/**
 * Gets the URI of a fixture.
 * @param segments - The path segments relative to the fixtures folder.
 */
export const fixtureUri = (...segments: string[]): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0];

  if (!folder) {
    throw new Error("The fixtures folder is not open.");
  }

  return vscode.Uri.joinPath(folder.uri, ...segments);
};

/**
 * Opens a fixture in the editor.
 * @param segments - The path segments relative to the fixtures folder.
 */
export const openFixture = async (
  ...segments: string[]
): Promise<vscode.TextEditor> =>
  vscode.window.showTextDocument(fixtureUri(...segments));

/**
 * Activates the extension under test.
 */
export const activateExtension = async (): Promise<
  vscode.Extension<unknown>
> => {
  const extension = vscode.extensions.getExtension(
    "mumincelal.vscode-openapify"
  );

  if (!extension) {
    throw new Error("The extension is not installed.");
  }

  await extension.activate();
  return extension;
};

/**
 * Waits until a condition returns a truthy value.
 * @param condition - The condition to poll.
 * @param description - What is awaited, used in the timeout error.
 */
export const waitFor = async <T>(
  condition: () => T | Promise<T>,
  description: string,
  timeout = 10000
): Promise<NonNullable<T>> => {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const result = await condition();
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(`Timed out waiting for ${description}`);
};
