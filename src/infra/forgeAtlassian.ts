import { asApp, asUser, assumeTrustedRoute } from '@forge/api';
import type { RetryOptions } from '../domain/retry';
import type { AtlassianPorts } from '../ports/atlassian';
import { ConfluenceAdapter } from './confluenceAdapter';
import { JiraAdapter } from './jiraAdapter';
import { TeamworkGraphAdapter } from './teamworkGraphAdapter';
import type { HttpResponse, Requester } from './http';

const HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

interface ForgeResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

const wrap = (response: ForgeResponse): HttpResponse => {
  const retryAfter = Number(response.headers.get('retry-after'));
  return { status: response.status, retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null, json: () => response.json() };
};

/**
 * Paths passed here are built by the adapters from validated identifiers and URLSearchParams,
 * so assumeTrustedRoute is only given non-user-controlled structure.
 */
const jiraRequester = (as: 'user' | 'app'): Requester => async (method, path, body) => {
  const client = as === 'user' ? asUser() : asApp();
  const init: { method: string; headers: Record<string, string>; body?: string } = { method, headers: HEADERS };
  if (body !== undefined) init.body = JSON.stringify(body);
  return wrap(await client.requestJira(assumeTrustedRoute(path), init));
};

const confluenceRequester = (as: 'user' | 'app'): Requester => async (method, path, body) => {
  const client = as === 'user' ? asUser() : asApp();
  const init: { method: string; headers: Record<string, string>; body?: string } = { method, headers: HEADERS };
  if (body !== undefined) init.body = JSON.stringify(body);
  return wrap(await client.requestConfluence(assumeTrustedRoute(path), init));
};

export function defaultRetry(): RetryOptions {
  return {
    maxAttempts: 3,
    baseDelayMs: 400,
    maxDelayMs: 4000,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    random: Math.random
  };
}

export function createForgePorts(): AtlassianPorts {
  const retry = defaultRetry();
  return {
    jira: new JiraAdapter(jiraRequester('user'), jiraRequester('app'), retry),
    confluence: new ConfluenceAdapter(confluenceRequester('user'), confluenceRequester('app'), retry),
    teamworkGraph: new TeamworkGraphAdapter((query, variables) => asUser().requestTeamworkGraph(query, variables))
  };
}



