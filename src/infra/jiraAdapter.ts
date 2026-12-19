import { AppError } from '../domain/errors';
import type { RetryOptions } from '../domain/retry';
import type { JiraIssueRecord, JiraPort, JiraProject, PageResult, Visibility } from '../ports/atlassian';
import { asArray, asNumber, asRecord, asString, errorForStatus, plainTextFromAdf, readJson, type Requester } from './http';

const ISSUE_FIELDS = ['summary', 'status', 'issuetype', 'project', 'duedate', 'updated', 'description'];
const KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}$/;
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;

export const isProjectKey = (value: string): boolean => KEY_PATTERN.test(value);
export const isIssueKey = (value: string): boolean => ISSUE_KEY_PATTERN.test(value);

/** Escape a value for use inside a double-quoted JQL string. */
export const jqlString = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function siteOrigin(self: string): string {
  try {
    return new URL(self).origin;
  } catch {
    return '';
  }
}

export function normalizeIssue(raw: unknown): JiraIssueRecord {
  const issue = asRecord(raw);
  const fields = asRecord(issue.fields);
  const key = asString(issue.key);
  const origin = siteOrigin(asString(issue.self));
  return {
    id: asString(issue.id),
    key,
    summary: asString(fields.summary),
    status: asString(asRecord(fields.status).name, 'Unknown'),
    issueType: asString(asRecord(fields.issuetype).name, 'Unknown'),
    projectKey: asString(asRecord(fields.project).key),
    dueDate: typeof fields.duedate === 'string' ? fields.duedate : null,
    updated: asString(fields.updated),
    bodyText: plainTextFromAdf(fields.description).trim(),
    canonicalUrl: origin && key ? `${origin}/browse/${key}` : ''
  };
}

export class JiraAdapter implements JiraPort {
  constructor(
    private readonly asUser: Requester,
    private readonly asApp: Requester,
    private readonly retry: RetryOptions
  ) {}

  async listProjects(query: string, startAt: number, limit: number): Promise<PageResult<JiraProject> & { nextStartAt: number | null }> {
    const params = new URLSearchParams({ startAt: String(startAt), maxResults: String(Math.min(limit, 50)), orderBy: 'key' });
    if (query) params.set('query', query.slice(0, 100));
    const data = asRecord(await readJson(this.asUser, 'GET', `/rest/api/3/project/search?${params}`, this.retry));
    const items = asArray(data.values).map(v => {
      const p = asRecord(v);
      return { id: asString(p.id), key: asString(p.key), name: asString(p.name) };
    });
    const isLast = data.isLast === true || items.length === 0;
    return { items, nextCursor: null, nextStartAt: isLast ? null : startAt + items.length };
  }

  async getProject(keyOrId: string): Promise<JiraProject | null> {
    if (!isProjectKey(keyOrId) && !/^\d{1,12}$/.test(keyOrId)) throw new AppError('VALIDATION_ERROR', 'Invalid Jira project key.');
    const data = await readJson(this.asUser, 'GET', `/rest/api/3/project/${encodeURIComponent(keyOrId)}`, this.retry);
    if (data === undefined) return null;
    const p = asRecord(data);
    return { id: asString(p.id), key: asString(p.key), name: asString(p.name) };
  }

  async searchIssues(jql: string, cursor: string | null, limit: number): Promise<PageResult<JiraIssueRecord>> {
    const body: Record<string, unknown> = { jql, maxResults: Math.min(limit, 50), fields: ISSUE_FIELDS };
    if (cursor) body.nextPageToken = cursor;
    const data = asRecord(await readJson(this.asUser, 'POST', '/rest/api/3/search/jql', this.retry, body));
    const items = asArray(data.issues).map(normalizeIssue);
    const next = asString(data.nextPageToken);
    return { items, nextCursor: next || null };
  }

  async getIssue(key: string): Promise<JiraIssueRecord | null> {
    if (!isIssueKey(key)) throw new AppError('VALIDATION_ERROR', 'Invalid Jira issue key.');
    const params = new URLSearchParams({ fields: ISSUE_FIELDS.join(',') });
    const data = await readJson(this.asUser, 'GET', `/rest/api/3/issue/${encodeURIComponent(key)}?${params}`, this.retry);
    return data === undefined ? null : normalizeIssue(data);
  }

  async hasProjectPermission(projectKey: string, permission: 'CREATE_ISSUES' | 'BROWSE_PROJECTS'): Promise<boolean> {
    if (!isProjectKey(projectKey)) throw new AppError('VALIDATION_ERROR', 'Invalid Jira project key.');
    const params = new URLSearchParams({ projectKey, permissions: permission });
    const data = asRecord(await readJson(this.asUser, 'GET', `/rest/api/3/mypermissions?${params}`, this.retry));
    return asRecord(asRecord(asRecord(data.permissions)[permission])).havePermission === true;
  }

  /** Non-idempotent write: never retried automatically. */
  async createIssue(input: { projectKey: string; issueType: string; summary: string; description: string }): Promise<{ key: string; id: string; url: string }> {
    const body = {
      fields: {
        project: { key: input.projectKey },
        issuetype: { name: input.issueType },
        summary: input.summary,
        description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: input.description }] }] }
      }
    };
    const response = await this.asUser('POST', '/rest/api/3/issue', body);
    if (response.status < 200 || response.status >= 300) throw errorForStatus(response.status, response.retryAfterSeconds);
    const data = asRecord(await response.json());
    const key = asString(data.key);
    if (!key) throw new AppError('SOURCE_UNAVAILABLE', 'Jira did not return an issue key.');
    const origin = siteOrigin(asString(data.self));
    return { key, id: asString(data.id), url: origin ? `${origin}/browse/${key}` : '' };
  }

  async probeIssueAsApp(key: string): Promise<{ visibility: Visibility; updated: string | null }> {
    if (!isIssueKey(key)) throw new AppError('VALIDATION_ERROR', 'Invalid Jira issue key.');
    const response = await this.asApp('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=updated`);
    if (response.status === 200) return { visibility: 'visible', updated: asString(asRecord(asRecord(await response.json()).fields).updated) || null };
    if (response.status === 404 || response.status === 403 || response.status === 401) return { visibility: 'forbidden_or_missing', updated: null };
    throw errorForStatus(response.status, response.retryAfterSeconds);
  }
}

export const updatedNumber = (value: string): number => asNumber(Date.parse(value), 0);

