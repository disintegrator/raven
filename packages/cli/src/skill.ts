// The skill that teaches an agent to drive raven: one Markdown file. It is kept at skills/raven in
// the repository, where `npx skills add` finds it, and it is built into the command, so that
// `raven mcp` can hand the same words to a host that takes skills over MCP (mcp.ts). Run from
// source, the file is read where it lies; a binary carries it.
import text from '../../../skills/raven/SKILL.md' with { type: 'text' };

/** The skill's name: its folder, the `name` in its frontmatter, and the last part of its address over MCP. */
export const SKILL_NAME = 'raven';

/** SKILL.md, word for word. */
export const skillText: string = text;
