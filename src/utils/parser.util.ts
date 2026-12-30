import YAML from "js-yaml";

export const parseFileContent = (content: string, ext: string) => {
  try {
    switch (ext) {
      case ".json":
        return JSON.parse(content);
      case ".yaml":
      case ".yml":
        return YAML.load(content);
      case ".plaintext":
        if (content.match(/^\s*[{[]/)) {
          return JSON.parse(content);
        }

        return YAML.load(content);
      default:
        throw new Error(`Unsupported file extension: ${ext}`);
    }
  } catch (error) {
    throw new Error(
      `Failed to parse content: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    );
  }
};

/**
 * Parses the content of an open document based on its VS Code language.
 * @param content - The document content.
 * @param languageId - The language identifier of the document.
 * @returns The parsed content.
 */
export const parseDocumentContent = (content: string, languageId: string) => {
  switch (languageId) {
    case "json":
      return parseFileContent(content, ".json");
    case "yaml":
    case "yml":
      return parseFileContent(content, ".yaml");
    default:
      return parseFileContent(content, ".plaintext");
  }
};
