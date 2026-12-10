# AGENTS.md — CORTEX Dependency & Tool Guardrails

This project uses **CORTEX** (read-only public catalog and package lifecycle checker) to verify third-party packages and services before they are installed.

- MCP server: `https://pomfret-coding-index.vercel.app/api/mcp`
- Agent guide: `https://pomfret-coding-index.vercel.app/llms.txt`
- Stack check API: `POST https://pomfret-coding-index.vercel.app/api/stack-check`

## Project Requirements
- No strict project flags selected yet; verify package lifecycle (retired, end-of-life, deprecated) and check citations before installing.

## Rules for Coding Agents
1. **Before adding a direct dependency, upgrading a major version, or editing `package.json`**, call `check_cortex_tool` (for one package with its planned version) or `check_cortex_stack` (for a whole stack of up to 20 tools).
2. **Before picking a new library, API, or service**, call `shortlist_cortex` with the need and the active requirement flags above.
3. **Report verdicts and citations clearly.** If package.useInstead names a replacement for the checked version, name it in your final reply, cite its source and include any compatibility condition the publisher gives.
4. **Tell the user about the options CORTEX lists.** When CORTEX returns a tested starter (`replacement`) or other `alternatives` (a built-in browser or Node API, a publisher's successor, a catalog peer), describe them and let the user choose before adding a package.
5. **Check unlisted names carefully.** If CORTEX flags an `unlisted-package` or `newly-published` caution, verify the exact package name exists on npmjs.com before installing. The Claude Code hook's cautions arrive as context next to the result of the install or edit it let through ("CORTEX cautions for this change"): check those names the same way and tell the user what CORTEX noted.
6. **Privacy boundary:** Send only public package names, planned versions, and project requirement flags to CORTEX. Never send local file paths, workspace names, secrets, student names, ages, or personal goals.
7. **Offline fallback:** If CORTEX cannot be reached, note that fact clearly and proceed with your own engineering judgment.
