import * as vscode from "vscode";
import { Logger } from "../logger";
import {
  getRelativePath,
  isSameTarget,
  RefFile,
  type RefTarget
} from "./ref.file";
import { RefResolver, type ResolvedNode } from "./ref.resolver";

const FILES = "**/*.{json,yaml,yml}";
const EXCLUDED_FILES = "**/node_modules/**";
const BATCH_SIZE = 20;

// Limits for suggestions, which have to be fast
const MAX_NEARBY_FILES = 500;
const MAX_NEARBY_LENGTH = 1_000_000;

/**
 * Loads files with $refs and searches them. Open documents are preferred over
 * the disk, so unsaved changes are included.
 */
export class RefRepository {
  private readonly cache = new WeakMap<
    vscode.TextDocument,
    { version: number; file: RefFile | undefined }
  >();

  /** The files of the last call of loadNearby. */
  private nearby = new Map<
    string,
    { content: string; file: RefFile | undefined }
  >();

  /**
   * Gets the file of an open document.
   * @returns The file, or undefined if the document cannot be parsed.
   */
  getDocument(document: vscode.TextDocument): RefFile | undefined {
    const cached = this.cache.get(document);
    if (cached?.version === document.version) {
      return cached.file;
    }

    const file = this.parse(document.uri, document.getText());
    this.cache.set(document, { version: document.version, file });
    return file;
  }

  /**
   * Loads a file.
   * @returns The file, or undefined if it cannot be read or parsed.
   */
  async load(uri: vscode.Uri): Promise<RefFile | undefined> {
    return (await this.read(uri))?.parse();
  }

  /**
   * Finds the node of a target, also if it is behind other $refs.
   * @returns The node, or undefined if it does not exist.
   */
  async resolve(target: RefTarget): Promise<ResolvedNode | undefined> {
    return new RefResolver((uri) => this.load(uri)).resolve(target);
  }

  /**
   * Finds the last node that exists on the way to a target that does not.
   */
  async findParent(target: RefTarget): ReturnType<RefResolver["findParent"]> {
    return new RefResolver((uri) => this.load(uri)).findParent(target);
  }

  /**
   * Finds every reference to a node, in the workspace and in open documents.
   * @param target - The node to search for.
   * @param token - Stops the search.
   */
  async findReferences(
    target: RefTarget,
    token: vscode.CancellationToken
  ): Promise<vscode.Location[]> {
    const locations: vscode.Location[] = [];

    for await (const file of this.search(target.uri, token)) {
      for (const ref of file.getRefs()) {
        if (isSameTarget(ref.target, target)) {
          locations.push(new vscode.Location(file.uri, ref.range));
        }
      }
    }

    return token.isCancellationRequested ? [] : locations;
  }

  /**
   * Loads every file that can refer to a file.
   * @param target - The file. It is always included, because components can
   * be used by name in it.
   * @param token - Stops the search.
   * @param onSkip - Called for each file with $refs that cannot be parsed.
   */
  async *search(
    target: vscode.Uri,
    token: vscode.CancellationToken,
    onSkip?: (uri: vscode.Uri, content: string) => void
  ): AsyncGenerator<RefFile> {
    const uris = await this.findFiles(target, token);

    for (let i = 0; i < uris.length; i += BATCH_SIZE) {
      if (token.isCancellationRequested) {
        return;
      }

      const batch = uris.slice(i, i + BATCH_SIZE);
      const sources = await Promise.all(batch.map((uri) => this.read(uri)));

      for (const [index, source] of sources.entries()) {
        const uri = batch[index];
        // Parsing is slow, so skip the files without $refs
        if (
          !source ||
          (!source.content.includes("$ref") &&
            uri.toString() !== target.toString())
        ) {
          continue;
        }

        const file = source.parse();
        if (file) {
          yield file;
        } else {
          onSkip?.(uri, source.content);
        }
      }
    }
  }

  /**
   * Loads the files around a file, starting with the nearest ones. In large
   * workspaces the files that are far away are left out.
   * @param source - The file, which is not included.
   * @param token - Stops the search.
   */
  async loadNearby(
    source: vscode.Uri,
    token: vscode.CancellationToken
  ): Promise<RefFile[]> {
    const uris = (await this.findFiles(source, token))
      .filter((uri) => uri.toString() !== source.toString())
      .map((uri) => ({ uri, path: getRelativePath(source, uri) }))
      .filter(({ path }) => path !== undefined)
      .map(({ uri, path = "" }) => ({
        uri,
        path,
        depth: path.split("/").length
      }))
      .sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : 1))
      .slice(0, MAX_NEARBY_FILES);
    const nearby: typeof this.nearby = new Map();

    for (let i = 0; i < uris.length; i += BATCH_SIZE) {
      if (token.isCancellationRequested) {
        return [];
      }

      const batch = uris.slice(i, i + BATCH_SIZE);
      const sources = await Promise.all(batch.map(({ uri }) => this.read(uri)));

      for (const [index, source] of sources.entries()) {
        if (source && source.content.length <= MAX_NEARBY_LENGTH) {
          const { content } = source;
          const key = batch[index].uri.toString();
          const cached = this.nearby.get(key);
          nearby.set(
            key,
            cached?.content === content
              ? cached
              : { content, file: source.parse() }
          );
        }
      }
    }

    this.nearby = nearby;
    return [...nearby.values()].flatMap(({ file }) => file ?? []);
  }

  /** Reads a file without parsing it. */
  private async read(
    uri: vscode.Uri
  ): Promise<
    { content: string; parse: () => RefFile | undefined } | undefined
  > {
    const document = vscode.workspace.textDocuments.find(
      (document) => document.uri.toString() === uri.toString()
    );

    if (document) {
      return {
        content: document.getText(),
        parse: () => this.getDocument(document)
      };
    }

    try {
      const content = new TextDecoder().decode(
        await vscode.workspace.fs.readFile(uri)
      );
      return { content, parse: () => this.parse(uri, content) };
    } catch {
      return undefined;
    }
  }

  private async findFiles(
    target: vscode.Uri,
    token: vscode.CancellationToken
  ): Promise<vscode.Uri[]> {
    const uris = await vscode.workspace.findFiles(
      FILES,
      EXCLUDED_FILES,
      undefined,
      token
    );
    const open = vscode.workspace.textDocuments
      .filter(
        ({ uri, languageId }) =>
          uri.scheme === "file" && ["json", "yaml"].includes(languageId)
      )
      .map(({ uri }) => uri);

    return [
      ...new Map(
        [...uris, ...open, target].map((uri) => [uri.toString(), uri])
      ).values()
    ];
  }

  private parse(uri: vscode.Uri, content: string): RefFile | undefined {
    try {
      return new RefFile(uri, content);
    } catch (error) {
      // Expected while typing
      Logger.warn(
        `No $ref navigation in ${uri.fsPath}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
      );
      return undefined;
    }
  }
}
