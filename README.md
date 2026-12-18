# QB64 for Visual Studio Code

QB64 language support with no build step and no npm dependencies.

## Features

- **Syntax highlighting** for `.bas`, `.bi` and `.bm` files.
- **Go to Definition** (F12, or Ctrl/Cmd+click) for:
  - `SUB` and `FUNCTION`, including those in `DECLARE LIBRARY` blocks
  - `TYPE` and its fields (`p.x` jumps to field `x`)
  - `CONST`
  - `DIM`, `DIM SHARED`, `REDIM`, `STATIC`, `COMMON SHARED` variables, and SUB/FUNCTION parameters
  - labels and line numbers (`GOTO`, `GOSUB`)
- **Outline** of SUBs, FUNCTIONs, TYPEs, constants, variables and labels.

Names are matched without case and without type suffix, as in QB64: `Score%` finds `DIM score AS INTEGER`.
Inside a SUB or FUNCTION, its own locals come first; otherwise module-level symbols are used.
Definitions are found in the current file, the files it `$INCLUDE`s, and the files that include it.

Variables that are never declared (implicit variables) have no definition to jump to.

## Development

- Run: open this folder in VS Code and press F5.
- Test the scanner: `node test/parser.test.js`
- Package: `npx @vscode/vsce package` (needs Node only on your machine; users of the extension don't need it).

## Files

| File | Purpose |
| --- | --- |
| `package.json` | Extension manifest |
| `extension.js` | Go to definition and outline (VS Code API) |
| `parser.js` | QB64 symbol scanner (plain JavaScript) |
| `language-configuration.json` | Comments, brackets, indentation |
| `syntaxes/qb64.tmLanguage.json` | Grammar |

## Credits

- Syntax grammar from [QB64-QB64pe-VSCode-Extension](https://github.com/GeorgeMcGinn/QB64-QB64pe-VSCode-Extension) by George McGinn, MIT license (see `syntaxes/LICENSE-qb64-grammar`).
- Started from [vscode-language-pascal](https://github.com/alefragnani/vscode-language-pascal) by Alessandro Fragnani, MIT license.
- Adapted by [Sylvain Hallé](https://github.com/sylvainhalle), with much help from Claude Opus 5.5.
