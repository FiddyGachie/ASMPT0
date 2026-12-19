export const SCHEMA_VERSION = 1;

export type Role = "viewer" | "contributor" | "reviewer" | "approver" | "admin";
export type Permission = "read" | "contribute" | "review" | "approve" | "admin";

export type AssumptionLifecycle =
  | "candidate"
  | "active"
  | "challenged"
  | "invalidated"
  | "reinstated"
  | "retired";
export type EvidencePolarity =
  | "supports"
  | "contradicts"
  | "contextual"
  | "unknown";
export type ReviewState = "unreviewed" | "verified" | "rejected" | "superseded";
export type Freshness =
  | "current"
  | "stale"
  | "source_deleted"
  | "access_lost"
  | "unknown";
export type Provider = "jira" | "confluence" | "manual" | "synthetic";
export type VerificationClass = "verified" | "inferred";
export type EdgeStatus = "active" | "retracted";
export type NodeType =
  | "assumption"
  | "evidence"
  | "decision"
  | "commitment"
  | "milestone"
  | "workstream_team"
  | "jira_issue"
  | "confluence_page";

export interface Versioned {
  id: string;
  version: number;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  accountId: string;
  role: Role;
  addedBy: string;
  addedAt: string;
}

export interface Workspace extends Versioned {
  installationId: string;
  name: string;
  description: string;
  ownerRef: string;
  timezone: string;
  status: "active" | "archived";
  synthetic: boolean;
  namespace: string | null;
  members: Member[];
  settings: { retentionDays: number };
  createdBy: string;
}

export interface SourceRef {
  provider: Provider;
  cloudId: string | null;
  containerId: string | null;
  objectId: string;
  objectType: string;
  canonicalUrl: string;
  version: string | null;
  lastModifiedAt: string | null;
  excerptLocator: string | null;
}

export interface Assumption extends Versioned {
  workspaceId: string;
  title: string;
  statement: string;
  rationale: string;
  department: string;
  ownerRef: string;
  lifecycleState: AssumptionLifecycle;
  expectedValidUntil: string | null;
  reviewDueAt: string | null;
  reviewRequired: boolean;
  reviewReason: string | null;
  sourceRefs: SourceRef[];
  fingerprint: string | null;
  origin: "manual" | "discovery" | "synthetic";
  createdBy: string;
  lifecycleHistory: LifecycleEntry[];
}

export interface LifecycleEntry {
  from: AssumptionLifecycle;
  to: AssumptionLifecycle;
  actor: string;
  rationale: string;
  at: string;
  automated: boolean;
  version: number;
}

export interface Evidence extends Versioned {
  workspaceId: string;
  assumptionId: string;
  title: string;
  excerpt: string;
  polarity: EvidencePolarity;
  reviewState: ReviewState;
  sourceRef: SourceRef;
  sourceVersion: string | null;
  sourceUpdatedAt: string | null;
  observedAt: string;
  capturedAt: string;
  capturedBy: string;
  extractionMethod: "manual" | "heuristic_v1" | "synthetic";
  freshnessState: Freshness;
  reviewerRef: string | null;
  reviewedAt: string | null;
  reviewRationale: string | null;
  supersedesEvidenceId: string | null;
  suspectedInjection: boolean;
  contentHash: string | null;
  changeDetectedAt: string | null;
}

export interface GraphNodeRecord extends Versioned {
  workspaceId: string;
  nodeType: Exclude<
    NodeType,
    "assumption" | "evidence" | "jira_issue" | "confluence_page"
  >;
  title: string;
  description: string;
  ownerRef: string | null;
  dueDate: string | null;
  status: "open" | "closed";
  sourceRefs: SourceRef[];
  createdBy: string;
}

export interface WorkItem extends Versioned {
  workspaceId: string;
  provider: "jira" | "confluence" | "synthetic";
  providerObjectId: string;
  issueKey: string | null;
  title: string;
  status: string;
  projectRef: string | null;
  dueDate: string | null;
  sourceUpdatedAt: string | null;
  canonicalUrl: string;
  /** Jira issue ID or Confluence page ID. Needed to build ARIs. Null for records synced before this field existed. */
  externalId: string | null;
  /** Jira assignee Atlassian account ID. Null when unassigned, undefined for records synced before this field existed. */
  assigneeId?: string | null;
  syncState: Freshness;
  contentHash: string | null;
  bodyExcerpt: string;
  nodeType: "jira_issue" | "confluence_page";
}

export interface Relationship extends Versioned {
  workspaceId: string;
  fromNodeType: NodeType;
  fromNodeId: string;
  toNodeType: NodeType;
  toNodeId: string;
  relationshipType: string;
  verificationClass: VerificationClass;
  /** Unreviewed proposals never participate in propagation. */
  reviewState: "proposed" | "reviewed" | "rejected";
  status: EdgeStatus;
  rationale: string;
  provenanceEvidenceIds: string[];
  sourceRefs: SourceRef[];
  createdBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewRationale: string | null;
  /** Set when the proposal was suggested from Teamwork Graph (still unverified until a reviewer decides). */
  suggestedVia: "teamwork_graph" | null;
  synthetic: boolean;
}

export type InvestigationStatus =
  | "queued"
  | "processing"
  | "needs_review"
  | "reviewed"
  | "resolved"
  | "dismissed"
  | "partially_failed"
  | "failed";

export type ImpactClass =
  | "confirmed_dependency"
  | "possible_exposure"
  | "context_only"
  | "unknown";

export interface ImpactPath {
  id: string;
  targetNodeType: NodeType;
  targetNodeId: string;
  pathNodeIds: string[];
  pathRelationshipIds: string[];
  depth: number;
  impactClass: ImpactClass;
  confidenceClass: "verified_only" | "includes_inferred";
  explanation: string;
  reviewerDecision: null | {
    decision: "confirmed" | "dismissed";
    rationale: string;
    reviewer: string;
    at: string;
  };
}

export interface AssessmentSnapshot {
  state: "unverified" | "supported" | "challenged" | "needs_review";
  reasons: string[];
  counts: {
    verifiedSupport: number;
    verifiedContradiction: number;
    staleVerified: number;
    unreviewed: number;
    excluded: number;
  };
  contradictoryEvidenceIds: string[];
  supportingEvidenceIds: string[];
}

export interface Investigation extends Versioned {
  workspaceId: string;
  triggerType: "evidence_verified" | "source_changed" | "manual";
  triggerRef: string;
  assumptionId: string;
  status: InvestigationStatus;
  graphVersion: string;
  policyVersion: string;
  assessmentSnapshot: AssessmentSnapshot;
  impactPaths: ImpactPath[];
  truncation: {
    truncated: boolean;
    reason: string | null;
    nodeCount: number;
    maxDepth: number;
    maxNodes: number;
  };
  unresolvedQuestions: string[];
  suggestedActions: SuggestedAction[];
  reviewerDecision: null | {
    decision: "resolved" | "dismissed";
    rationale: string;
    reviewer: string;
    at: string;
  };
  createdBy: string;
}

export interface SuggestedAction {
  id: string;
  actionType: "create_jira_issue";
  title: string;
  rationale: string;
}

export type InterventionStatus =
  | "proposed"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "executing"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface JiraIssuePayload {
  projectKey: string;
  issueType: string;
  summary: string;
  description: string;
}

export interface Intervention extends Versioned {
  workspaceId: string;
  investigationId: string;
  actionType: "create_jira_issue";
  targetProvider: "jira";
  targetRef: string;
  proposedPayload: JiraIssuePayload;
  payloadHash: string;
  previewText: string;
  status: InterventionStatus;
  idempotencyKey: string;
  requestedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  decisionRationale: string | null;
  executedBy: string | null;
  executedAt: string | null;
  resultRef: string | null;
  resultUrl: string | null;
  errorCode: string | null;
  attempts: number;
}

export interface AuditEvent {
  id: string;
  installationId: string;
  workspaceId: string | null;
  actorType: "account" | "system";
  actorRef: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeVersion: number | null;
  afterVersion: number | null;
  rationale: string | null;
  correlationId: string;
  occurredAt: string;
  safeMetadata: Record<string, string | number | boolean | null>;
  schemaVersion: number;
}

export type SourceHealth = "ok" | "degraded" | "access_lost" | "never_synced";

export interface SourceConnection extends Versioned {
  workspaceId: string;
  provider: "jira" | "confluence";
  /** Jira project key or Confluence space key. */
  containerKey: string;
  containerId: string;
  displayName: string;
  connectedBy: string;
  health: SourceHealth;
  lastSuccessfulSyncAt: string | null;
  lastAttemptAt: string | null;
  lastErrorCode: string | null;
  checkpoint: {
    cursor: string | null;
    updatedSince: string | null;
    newestSeen: string | null;
  };
  itemCount: number;
}

export interface Job extends Versioned {
  workspaceId: string;
  type: "source_sync" | "discovery" | "reconcile";
  idempotencyKey: string;
  status: "running" | "succeeded" | "failed" | "partial";
  attempts: number;
  cursor: string | null;
  startedAt: string;
  finishedAt: string | null;
  safeError: string | null;
  correlationId: string;
  summary: Record<string, number | string | boolean | null>;
}

export interface ChangeRecord {
  id: string;
  workspaceId: string;
  provider: string;
  objectId: string;
  changeClass:
    | "new"
    | "changed"
    | "unchanged"
    | "deleted"
    | "inaccessible"
    | "parse_failed"
    | "unsupported";
  previousVersion: string | null;
  currentVersion: string | null;
  previousHash: string | null;
  currentHash: string | null;
  detectedAt: string;
  affectedEvidenceIds: string[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface Principal {
  accountId: string;
}
