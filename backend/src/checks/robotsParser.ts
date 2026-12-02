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

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Percent-decode a path so an encoded rule and a plain URL compare equal, while
 * leaving %2F alone because an encoded slash is not a path separator.
 */
function normalizePath(path: string): string {
  const guarded = path.replace(/%2f/gi, '%252F');
  try {
    return decodeURIComponent(guarded);
  } catch {
    return path;
  }
}

/**
 * RFC 9309 path matching: the rule is a prefix of the URL path, `*` stands for
 * any run of characters and a trailing `$` anchors the end of the path.
 */
export function matchesPath(rulePath: string, target: string): boolean {
  if (!rulePath) return false;

  let pattern = rulePath;
  let anchored = false;
  if (pattern.endsWith('$')) {
    anchored = true;
    pattern = pattern.slice(0, -1);
  }
  // Rules are rooted at the site root. A leading wildcard is kept as written so
  // `Disallow: *` still reads as "everything".
  if (!pattern.startsWith('/') && !pattern.startsWith('*')) pattern = `/${pattern}`;

  const source = normalizePath(pattern).split('*').map(escapeRegex).join('.*');
  const path = target.startsWith('/') ? target : `/${target}`;
  return new RegExp(`^${source}${anchored ? '$' : ''}`).test(normalizePath(path));
}

/** Rules keyed by agent token, built once per parsed file. */
const agentIndexes = new WeakMap<ParsedRobots, Map<string, RobotsRule[]>>();

/**
 * Index every group by the agents it names, merging groups that repeat an
 * agent, which is what the standard asks for. Scanning the group list per agent
 * instead was quadratic: a 500 KB robots.txt naming seventeen thousand agents
 * held the event loop for four seconds.
 */
function agentIndex(parsed: ParsedRobots): Map<string, RobotsRule[]> {
  let index = agentIndexes.get(parsed);
  if (index) return index;
  index = new Map();
  for (const group of parsed.groups) {
    for (const agent of new Set(group.agents)) {
      let rules = index.get(agent);
      if (!rules) {
        rules = [];
        index.set(agent, rules);
      }
      for (const rule of group.rules) rules.push(rule);
    }
  }
  agentIndexes.set(parsed, index);
  return index;
}

/**
 * Every rule that applies to an agent. The wildcard group is used only when no
 * group names the agent.
 */
function rulesFor(parsed: ParsedRobots, agent: string): RobotsRule[] | undefined {
  const index = agentIndex(parsed);
  return index.get(agent.toLowerCase()) ?? index.get('*');
}

/**
 * The rule that decides a path: the longest matching rule wins, and Allow wins a
 * tie. Returns undefined when nothing matches, which means the path is open.
 */
export function matchedRule(
  parsed: ParsedRobots,
  agent: string,
  path: string
): RobotsRule | undefined {
  const rules = rulesFor(parsed, agent);
  if (!rules) return undefined;

  let best: RobotsRule | undefined;
  let bestLength = -1;
  for (const rule of rules) {
    // An empty Disallow or Allow value imposes nothing.
    if (!rule.path) continue;
    if (!matchesPath(rule.path, path)) continue;
    if (
      rule.path.length > bestLength ||
      (rule.path.length === bestLength && rule.type === 'allow')
    ) {
      best = rule;
      bestLength = rule.path.length;
    }
  }
  return best;
}

/** True when the agent may not fetch this path. */
export function isPathBlocked(parsed: ParsedRobots, agent: string, path: string): boolean {
  return matchedRule(parsed, agent, path)?.type === 'disallow';
}

/** True when the agent is disallowed from the site root, so from the whole site. */
export function isAgentBlocked(parsed: ParsedRobots, agent: string): boolean {
  return isPathBlocked(parsed, agent, '/');
}

/** True only when every crawler is blocked from the whole site. */
export function blocksAllCrawlers(text: string): boolean {
  const parsed = parseRobots(text);
  const index = agentIndex(parsed);
  if (!index.has('*')) return false;
  if (!isAgentBlocked(parsed, '*')) return false;

  // A named group that re-opens the site means at least one crawler still gets in.
  for (const agent of index.keys()) {
    if (agent !== '*' && !isAgentBlocked(parsed, agent)) return false;
  }
  return true;
}

/**
 * Crawlers that feed AI answer engines and model training corpora.
 * Reviewed August 2026. Vendors rename these tokens, so re-check the published
 * lists before trusting a pass here.
 */
export const AI_CRAWLERS: { agent: string; label: string }[] = [
  { agent: 'GPTBot', label: 'GPTBot (ChatGPT)' },
  { agent: 'OAI-SearchBot', label: 'OAI-SearchBot (ChatGPT Search)' },
  { agent: 'ChatGPT-User', label: 'ChatGPT-User (browsing)' },
  { agent: 'ClaudeBot', label: 'ClaudeBot (Claude)' },
  { agent: 'Claude-User', label: 'Claude-User (Claude browsing)' },
  { agent: 'Claude-SearchBot', label: 'Claude-SearchBot (Claude search)' },
  { agent: 'PerplexityBot', label: 'PerplexityBot' },
  { agent: 'Perplexity-User', label: 'Perplexity-User (browsing)' },
  { agent: 'Google-Extended', label: 'Google-Extended (Gemini)' },
  { agent: 'Applebot-Extended', label: 'Applebot-Extended' },
  { agent: 'meta-externalagent', label: 'meta-externalagent (Meta AI)' },
  { agent: 'Meta-ExternalFetcher', label: 'Meta-ExternalFetcher (Meta AI)' },
  { agent: 'Amazonbot', label: 'Amazonbot (Alexa)' },
  { agent: 'DuckAssistBot', label: 'DuckAssistBot (DuckAssist)' },
  { agent: 'MistralAI-User', label: 'MistralAI-User (Le Chat)' },
  { agent: 'cohere-ai', label: 'cohere-ai' },
  { agent: 'YouBot', label: 'YouBot (You.com)' },
  { agent: 'CCBot', label: 'CCBot (Common Crawl)' },
  { agent: 'Bytespider', label: 'Bytespider' },
];

/** Labels of the AI crawlers that may not fetch the given path, the site root by default. */
export function blockedAiCrawlers(text: string, path = '/'): string[] {
  const parsed = parseRobots(text);
  return AI_CRAWLERS.filter(({ agent }) => isPathBlocked(parsed, agent, path)).map(
    ({ label }) => label
  );
}
