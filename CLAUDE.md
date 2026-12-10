# CLAUDE.md

@AGENTS.md

## Connecting CORTEX in Claude Code
```sh
claude mcp add --transport http cortex https://pomfret-coding-index.vercel.app/api/mcp
```

If `.claude/settings.json` and `.claude/hooks/cortex-guard.mjs` are installed in this repository, Claude Code checks `npm install` / `pnpm add` / `yarn add` / `bun add` commands and `package.json` edits against CORTEX before they run. The hook sends only the dependencies a change adds or changes. A blocked call comes back with CORTEX's reason. A call it lets through may come with context next to its result: "CORTEX cautions for this change" and `[cortex-guard]` notes, such as a package not sent or not checked.
