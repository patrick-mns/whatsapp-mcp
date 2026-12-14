import {
  siClaude,
  siCline,
  siCursor,
  siGithubcopilot,
  siGooglegemini,
  siJetbrains,
  siLmstudio,
  siN8n,
  siOllama,
  siPerplexity,
  siRaycast,
  siWarp,
  siWindsurf,
  type SimpleIcon,
} from 'simple-icons';

export interface Brand {
  title: string;
  /** Background color for the agent's circle. */
  color: string;
  /** 24×24 SVG path from Simple Icons (CC0), or null to show the initial. */
  path: string | null;
}

/** Matched against the client name the MCP client reports (e.g. "claude-code", "cursor-vscode"). */
const RULES: [RegExp, SimpleIcon, string?][] = [
  [/^claude[-_ ]?code/i, siClaude, 'Claude Code'],
  [/claude[-_ ]?desktop/i, siClaude, 'Claude Desktop'],
  [/claude/i, siClaude, 'Claude'],
  [/cursor/i, siCursor, 'Cursor'],
  [/windsurf|codeium/i, siWindsurf, 'Windsurf'],
  [/copilot/i, siGithubcopilot, 'GitHub Copilot'],
  [/gemini/i, siGooglegemini, 'Gemini'],
  [/cline/i, siCline, 'Cline'],
  [/warp/i, siWarp, 'Warp'],
  [/raycast/i, siRaycast, 'Raycast'],
  [/jetbrains|intellij|webstorm|pycharm/i, siJetbrains, 'JetBrains'],
  [/ollama/i, siOllama, 'Ollama'],
  [/lm[-_ ]?studio/i, siLmstudio, 'LM Studio'],
  [/n8n/i, siN8n, 'n8n'],
  [/perplexity/i, siPerplexity, 'Perplexity'],
];

const NAMES: Record<string, string> = {
  'visual-studio-code': 'VS Code',
  vscode: 'VS Code',
  zed: 'Zed',
  goose: 'Goose',
};

export function brandFor(clientName: string): Brand {
  for (const [re, icon, title] of RULES) {
    if (re.test(clientName)) return { title: title ?? icon.title, color: `#${icon.hex}`, path: icon.path };
  }
  const title = NAMES[clientName.toLowerCase()] ?? clientName.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { title, color: '', path: null };
}
