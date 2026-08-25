export interface RobotsRule {
  type: 'allow' | 'disallow';
  path: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/**
 * Parse robots.txt into user-agent groups. Consecutive User-agent lines share
 * one rule block, which is how the standard defines grouping.
 */
export function parseRobots(text: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastLineWasAgent = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;

    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (!current || !lastLineWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastLineWasAgent = true;
      continue;
    }

    lastLineWasAgent = false;
    if (key === 'sitemap') {
      sitemaps.push(value);
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ type: key, path: value });
    }
  }

  return { groups, sitemaps };
}

/** The group that applies to a given user agent: an exact match wins over the wildcard. */
function groupFor(parsed: ParsedRobots, agent: string): RobotsGroup | undefined {
  const needle = agent.toLowerCase();
  return (
    parsed.groups.find((g) => g.agents.includes(needle)) ??
    parsed.groups.find((g) => g.agents.includes('*'))
  );
}

/** True when the agent is disallowed from the whole site. */
export function isAgentBlocked(parsed: ParsedRobots, agent: string): boolean {
  const group = groupFor(parsed, agent);
  if (!group) return false;
  const blocksRoot = group.rules.some((r) => r.type === 'disallow' && r.path === '/');
  if (!blocksRoot) return false;
  // An explicit Allow: / in the same group re-opens the site.
  return !group.rules.some((r) => r.type === 'allow' && r.path === '/');
}

/** True only when every crawler is blocked from the whole site. */
export function blocksAllCrawlers(text: string): boolean {
  const parsed = parseRobots(text);
  const wildcard = parsed.groups.find((g) => g.agents.includes('*'));
  if (!wildcard) return false;
  const blocksRoot = wildcard.rules.some((r) => r.type === 'disallow' && r.path === '/');
  return blocksRoot && !wildcard.rules.some((r) => r.type === 'allow' && r.path === '/');
}

/** Crawlers that feed AI answer engines and model training corpora. */
export const AI_CRAWLERS: { agent: string; label: string }[] = [
  { agent: 'GPTBot', label: 'GPTBot (ChatGPT)' },
  { agent: 'OAI-SearchBot', label: 'OAI-SearchBot (ChatGPT Search)' },
  { agent: 'ChatGPT-User', label: 'ChatGPT-User (browsing)' },
  { agent: 'ClaudeBot', label: 'ClaudeBot (Claude)' },
  { agent: 'Claude-Web', label: 'Claude-Web' },
  { agent: 'PerplexityBot', label: 'PerplexityBot' },
  { agent: 'Google-Extended', label: 'Google-Extended (Gemini)' },
  { agent: 'Applebot-Extended', label: 'Applebot-Extended' },
  { agent: 'CCBot', label: 'CCBot (Common Crawl)' },
  { agent: 'Bytespider', label: 'Bytespider' },
];

export function blockedAiCrawlers(text: string): string[] {
  const parsed = parseRobots(text);
  return AI_CRAWLERS.filter(({ agent }) => isAgentBlocked(parsed, agent)).map(({ label }) => label);
}
