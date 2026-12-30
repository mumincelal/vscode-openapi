<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/logo-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/logo-light.webp" alt="OpenAPI Viewer" width="400" height="64">
  </picture>
</h1>

<p align="center">
  Preview, validate and navigate OpenAPI and Swagger files in Visual Studio Code.
</p>

<p align="center">
  <a href="https://open-vsx.org/extension/mumincelal/vscode-openapify"><img src="https://img.shields.io/open-vsx/v/mumincelal/vscode-openapify?label=version&color=17875a" alt="Version"></a>
  <a href="https://open-vsx.org/extension/mumincelal/vscode-openapify"><img src="https://img.shields.io/open-vsx/dt/mumincelal/vscode-openapify?label=open%20vsx%20downloads&color=17875a" alt="Downloads from Open VSX"></a>
  <a href="https://github.com/mumincelal/vscode-openapi/blob/main/LICENSE"><img src="https://img.shields.io/github/license/mumincelal/vscode-openapi?color=17875a" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#guide">Guide</a> ·
  <a href="#reference">Reference</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/preview-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/preview-light.webp" alt="A YAML file on the left, and its preview on the right with the title, the server and the operations of the API.">
  </picture>
</p>

OpenAPI (Swagger) Viewer shows your API as readable documentation while you write it. It finds mistakes as you make them, and it understands `$ref`s, so you can jump to a component, rename it or create it, even if your API is split into many files.

> **Suggestions for `$ref`s, renaming and quick fixes are new.** Please [report](https://github.com/mumincelal/vscode-openapi/issues) what does not work for you.

## Features

**See your API**

- Live preview beside the editor, built with Swagger UI
- Updates while you type, without saving and without losing your place
- The same preview in your browser
- An outline of the file, to jump to any part of it

**Find mistakes**

- Validation of Swagger 2.0, OpenAPI 3.0 and OpenAPI 3.1
- Errors at the exact key or value
- Every broken `$ref`, also those to other files
- Suggestions for properties while you write YAML

**Find your way**

- Pick the target of a `$ref` from a list while you type
- Go to the target, or see it on hover
- List everything that uses a component
- Follow `$ref`s across files, in YAML and JSON

**Change it**

- Rename a component together with everything that refers to it
- Create a missing component or file with a quick fix
- Keep your comments and formatting

## Getting started

### 1. Install

Search for **OpenAPI (Swagger) Viewer** in the Extensions view, or get it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=mumincelal.vscode-openapify) or [Open VSX](https://open-vsx.org/extension/mumincelal/vscode-openapify). You can also use the command line:

```sh
code --install-extension mumincelal.vscode-openapify
```

It needs Visual Studio Code 1.125 or later. The [YAML extension of Red Hat](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) is installed with it.

| Version     | Preview and outline | Validation | `$ref`s | Property suggestions |
| ----------- | ------------------- | ---------- | ------- | -------------------- |
| OpenAPI 3.1 | Yes                 | Yes        | Yes     | In YAML              |
| OpenAPI 3.0 | Yes                 | Yes        | Yes     | In YAML              |
| Swagger 2.0 | Yes                 | Yes        | Yes     | In YAML              |

### 2. Open a file

Any JSON or YAML file with an `openapi` or `swagger` version works. There is nothing to configure. Here is one to try, save it as `openapi.yaml`:

```yaml
openapi: 3.0.3
info:
  title: Bookshop API
  version: 1.0.0
paths:
  /books:
    get:
      summary: List books
      responses:
        "200":
          description: The books
```

### 3. Show the preview

Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>, or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> on macOS. The preview button in the title bar of the editor does the same.

## Guide

- [Preview](#preview)
- [Validation](#validation)
- [Suggestions](#suggestions)
- [Outline](#outline)
- [Splitting an API into files](#splitting-an-api-into-files)
- [Writing references](#writing-references)
- [Finding your way](#finding-your-way)
- [Components used by name](#components-used-by-name)
- [Renaming components](#renaming-components)
- [Creating what is missing](#creating-what-is-missing)

### Preview

There are several ways to open it:

| From                    | How                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| Keyboard                | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>, or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> on macOS |
| Title bar of the editor | The preview button                                                                                      |
| Explorer                | Right-click a file, then **Preview Swagger File**                                                       |
| Command Palette         | **Preview Swagger File**, or **Preview Swagger File in Browser**                                        |

The preview updates while you type, and keeps the operations open that you are looking at. While the file has an error, the last version that worked stays visible.

Change how it looks in your settings:

```json
{
  "vscode-openapify.preview.docExpansion": "none",
  "vscode-openapify.preview.filter": true
}
```

If you try out requests that need a login, keep your credentials between sessions. This needs a fixed port, because browsers store data for each port:

```json
{
  "vscode-openapify.preview.persistAuthorization": true,
  "vscode-openapify.preview.port": 8090
}
```

A fixed port works for one window at a time.

### Validation

Files are checked while you type. Errors are underlined at the place that causes them, and listed in the Problems view. Some examples:

| You write                        | You see                                   | Where              |
| -------------------------------- | ----------------------------------------- | ------------------ |
| A response without a description | `Missing required property "description"` | The response       |
| `respnses:`                      | `Property "respnses" is not allowed here` | The misspelled key |
| `type: text`                     | `Value must be one of: array, boolean, …` | The value          |
| A `$ref` to nothing              | `Missing $ref pointer …`                  | The `$ref`         |

An error in a shared component is reported once, however often you use the component. Files that are not an API description are left alone.

Other files that your API refers to are read from disk, so save them to update the errors. To turn validation off, set `vscode-openapify.validation.enabled` to `false`.

### Suggestions

Press <kbd>Ctrl</kbd>+<kbd>Space</kbd> in a YAML file to see the properties that fit at the cursor. This works for Swagger 2.0, OpenAPI 3.0 and OpenAPI 3.1, where schemas also have the keywords of JSON Schema 2020-12. For `$ref`s, see [Writing references](#writing-references).

### Outline

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/outline-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/outline-light.webp" alt="The outline in the side bar. An operation is selected, and the cursor is on its line in the editor." width="860">
  </picture>
</p>

Open **OpenAPI Explorer** in the Activity Bar to see the structure of the file. Click an item to go to its line. The outline follows the file you are editing.

### Splitting an API into files

Move components to other files, and refer to them with a relative path:

```yaml
# openapi.yaml
responses:
  "200":
    description: The book
    content:
      application/json:
        schema:
          $ref: "schemas/book.yaml#/Book"
```

```yaml
# schemas/book.yaml
Book:
  type: object
  properties:
    title:
      type: string
```

Everything below works in both files. A file with only components needs no `openapi` or `swagger` version, and YAML files can refer to JSON files and the other way around. Changes count before you save them.

A `$ref` to a URL cannot be followed.

### Writing references

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/suggestions-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/suggestions-light.webp" alt="A list of schemas from this file and other files, for an empty reference" width="760">
  </picture>
</p>

Type `$ref: "` and pick a component. The list has what fits at that place: parameters below `parameters`, schemas below `schema`, and so on. It starts with the same file, followed by the files around it. Relative paths and quotes are written for you.

To see the components of one file, type its path and a `#`, such as `schemas/book.yaml#`.

<details>
<summary><strong>When a component is not in the list</strong></summary>

- **Files without an `openapi` or `swagger` version** are searched for objects that look like a component. If one is missing, type the path of its file and a `#` to see everything in it.
- **Large workspaces** are searched up to the 500 nearest files. Files of more than a megabyte are left out.
- **Other errors in the file**, such as wrong indentation, have to be corrected first.

</details>

### Finding your way

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/references-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/references-light.webp" alt="A tooltip on a reference that shows the schema from the other file" width="760">
  </picture>
</p>

| To                           | Do this                                                               |
| ---------------------------- | --------------------------------------------------------------------- |
| Go to the target             | Press <kbd>F12</kbd> on a `$ref`                                      |
| See the target               | Hover over a `$ref`                                                   |
| List everything that uses it | Press <kbd>Shift</kbd>+<kbd>F12</kbd> on a `$ref` or on the component |

If the target is a `$ref` itself, you go there first. Press <kbd>F12</kbd> again to go on.

### Components used by name

OpenAPI uses some components by name, without a `$ref`: security schemes, and schemas in the `mapping` of a `discriminator`.

```yaml
security:
  - api_key: []
components:
  securitySchemes:
    api_key:
      type: apiKey
      name: X-Api-Key
      in: header
```

Here `api_key` in `security` works like a `$ref`. You can go to the scheme, see it on hover, and rename it in both places. The name and the component have to belong to the same API description.

### Renaming components

Press <kbd>F2</kbd> on a component, or on a `$ref` to it, and type the new name. Renaming `Book` to `Publication` changes all of these, in every file of the workspace:

```diff
-Book:
+Publication:

-$ref: "schemas/book.yaml#/Book"
+$ref: "schemas/book.yaml#/Publication"

-$ref: "schemas/book.yaml#/Book/properties/title"
+$ref: "schemas/book.yaml#/Publication/properties/title"
```

A component with the same name in another file stays as it is. Names that are in use, or that OpenAPI does not allow, are rejected.

<details>
<summary><strong>What to know before you rename</strong></summary>

- **Other keys** cannot be renamed. `get` or `properties`, for example, have a meaning in OpenAPI.
- **Files with syntax errors** are skipped. If they contain the name, a message lists them.
- **A `discriminator` without a `mapping`** uses the names of schemas as values that your API sends and receives. Renaming such a schema changes your API.
- **Names in other files** are not updated. If a separate file uses a security scheme by name, change it there yourself.
- **The `node_modules` folder** is not searched.

</details>

### Creating what is missing

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/quick-fix-dark.webp">
    <img src="https://raw.githubusercontent.com/mumincelal/vscode-openapi/main/images/quick-fix-light.webp" alt="A reference to a schema that does not exist, with a quick fix to create it" width="760">
  </picture>
</p>

Write the `$ref` first, and let the extension create its target. Press <kbd>Ctrl</kbd>+<kbd>.</kbd>, or <kbd>Cmd</kbd>+<kbd>.</kbd> on macOS, on a broken `$ref`:

| The `$ref`                   | What is created                                          |
| ---------------------------- | -------------------------------------------------------- |
| `#/components/schemas/Order` | A schema in the same file, with its section if necessary |
| `schemas/book.yaml#/Author`  | A schema in the other file                               |
| `schemas/order.yaml#/Order`  | The file, if it does not exist, with the schema in it    |

You get the smallest component that is valid, for you to fill in. Its kind depends on the path, or on where you use it:

```yaml
components:
  parameters:
    Limit:
      name: Limit
      in: query
      schema:
        type: string
```

<details>
<summary><strong>When there is no quick fix</strong></summary>

- **Links** need an operation to point to, so there is nothing valid to create.
- **Sections that OpenAPI does not have**, such as `#/components/schema/Order`. Correct the path instead.
- **Parts of a component**, such as `#/components/schemas/Order/properties/id`, if the target is in a file with an `openapi` or `swagger` version.
- **Files with syntax errors** have to be corrected first.

</details>

## Reference

### Commands

| Command                             | Description                                         |
| ----------------------------------- | --------------------------------------------------- |
| **Preview Swagger File**            | Shows the preview beside the editor                 |
| **Preview Swagger File in Browser** | Shows the preview in your default browser           |
| **Refresh OpenAPI Explorer**        | Updates the outline, if it does not match your file |

### Keyboard shortcuts

These are the defaults of Visual Studio Code, except for the preview. You can change all of them.

| Action                 | Windows and Linux                             | macOS                                        |
| ---------------------- | --------------------------------------------- | -------------------------------------------- |
| Show the preview       | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> | <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> |
| Go to the target       | <kbd>F12</kbd>                                | <kbd>F12</kbd>                               |
| Find all uses          | <kbd>Shift</kbd>+<kbd>F12</kbd>               | <kbd>Shift</kbd>+<kbd>F12</kbd>              |
| Rename a component     | <kbd>F2</kbd>                                 | <kbd>F2</kbd>                                |
| Create what is missing | <kbd>Ctrl</kbd>+<kbd>.</kbd>                  | <kbd>Cmd</kbd>+<kbd>.</kbd>                  |

### Settings

| Setting                                         | Default | Description                                                                                             |
| ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------- |
| `vscode-openapify.preview.port`                 | `0`     | Port of the preview server. `0` picks a free port. Reload the window to apply a change.                 |
| `vscode-openapify.preview.docExpansion`         | `list`  | What is expanded when a preview opens: `list` (tags), `full` (tags and operations) or `none`.           |
| `vscode-openapify.preview.filter`               | `false` | Show a box to filter operations by tag.                                                                 |
| `vscode-openapify.preview.persistAuthorization` | `false` | Keep authorization data when a preview is reopened. To keep it between sessions, also set a fixed port. |
| `vscode-openapify.validation.enabled`           | `true`  | Validate OpenAPI and Swagger files and report problems.                                                 |

## Changelog

See what is new in the [changelog](https://github.com/mumincelal/vscode-openapi/blob/main/CHANGELOG.md).

## Contributing

Bug reports and ideas are welcome in the [issues](https://github.com/mumincelal/vscode-openapi/issues). To work on the code, you need Node.js 22 or later and [pnpm](https://pnpm.io):

```sh
pnpm install

pnpm watch   # compiles while you edit, press F5 in VS Code to try it
pnpm test    # runs the tests in a real VS Code
pnpm lint
pnpm exec vsce package   # writes the extension to a .vsix file
```

## License

[MIT](https://github.com/mumincelal/vscode-openapi/blob/main/LICENSE) © [Mümin Celal Pinar](https://github.com/mumincelal)
