# House conventions for this repository

Every project in this repository follows these conventions. Reviewers check for them.

1. **Naming.** Use camelCase for functions and variables, and PascalCase for classes. Name functions after what they return (`findBookmark`, not `doLookup`).
2. **Small functions.** Keep functions under about 30 lines; pull out helpers when a function does two things.
3. **Comments.** Write a one-line comment above each exported function saying what it is for. Don't comment the obvious.
4. **Imports.** Use ES module `import` syntax with the `node:` prefix for built-ins (`node:http`, `node:crypto`).
5. **Formatting.** Two-space indentation, double quotes, and semicolons.
