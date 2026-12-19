import type { TeamworkGraphPort } from './teamworkGraph';
/** Provider ports. Implementations call Jira/Confluence as the current user (asUser) unless stated. */

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueRecord {
  id: string;
  key: string;
  summary: string;
  status: string;
  issueType: string;
  projectKey: string;
  dueDate: string | null;
  updated: string;
  /** Plain-text body (bounded). Empty when the description is absent. */
  bodyText: string;
  canonicalUrl: string;
}

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
}

export interface ConfluencePageRecord {
  id: string;
  title: string;
  spaceId: string;
  status: string;
  versionNumber: number;
  updated: string;
  bodyText: string;
  canonicalUrl: string;
}

export interface PageResult<T> {
  items: T[];
  nextCursor: string | null;
}

/** Result of a visibility probe. `forbidden_or_missing` is intentionally ambiguous. */
export type Visibility = 'visible' | 'forbidden_or_missing' | 'deleted';

export interface JiraPort {
  listProjects(query: string, startAt: number, limit: number): Promise<PageResult<JiraProject> & { nextStartAt: number | null }>;
  getProject(keyOrId: string): Promise<JiraProject | null>;
  searchIssues(jql: string, cursor: string | null, limit: number): Promise<PageResult<JiraIssueRecord>>;
  getIssue(key: string): Promise<JiraIssueRecord | null>;
  /** True when the current user holds the project permission. */
  hasProjectPermission(projectKey: string, permission: 'CREATE_ISSUES' | 'BROWSE_PROJECTS'): Promise<boolean>;
  createIssue(input: { projectKey: string; issueType: string; summary: string; description: string }): Promise<{ key: string; id: string; url: string }>;
  /** Metadata-only probe made as the app (no user). Never returns content. */
  probeIssueAsApp(key: string): Promise<{ visibility: Visibility; updated: string | null }>;
}

export interface ConfluencePort {
  listSpaces(cursor: string | null, limit: number): Promise<PageResult<ConfluenceSpace>>;
  getSpaceByKey(key: string): Promise<ConfluenceSpace | null>;
  listPages(spaceId: string, cursor: string | null, limit: number): Promise<PageResult<ConfluencePageRecord>>;
  getPage(pageId: string): Promise<ConfluencePageRecord | null>;
  probePageAsApp(pageId: string): Promise<{ visibility: Visibility; versionNumber: number | null }>;
}

export interface AtlassianPorts {
  jira: JiraPort;
  confluence: ConfluencePort;
  teamworkGraph: TeamworkGraphPort;
}


