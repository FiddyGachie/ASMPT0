export type {
  Assumption, AssessmentSnapshot, AuditEvent, ChangeRecord, GraphNodeRecord, ImpactPath, Intervention, Investigation, Job, Member, Relationship, Role, SourceConnection, Workspace
} from '../domain/types';
export type { EvidenceView, EvidenceDiffResult } from '../services/evidenceService';
export type { DashboardSummary } from '../services/dashboardService';
export type { NodeSummary, GraphView } from '../services/graphService';
export type { InvestigationDetail } from '../services/investigationService';
export type { GoalExposureResult, SuggestionResult } from '../services/teamworkGraphService';
export type { SyncResult } from '../services/sourceService';
export type { DiscoveryResult } from '../services/discoveryService';
export type { ReviewResult } from '../services/evidenceService';

import type { Role } from '../domain/types';

export type View = 'overview' | 'workspaces' | 'assumptions' | 'evidence' | 'investigations' | 'explorer' | 'interventions' | 'audit' | 'settings' | 'help';

export interface WorkspaceWithRole {
  id: string;
  name: string;
  description: string;
  synthetic: boolean;
  namespace: string | null;
  version: number;
  members: { accountId: string; role: Role }[];
  myRole: Role;
}

export interface AppCtx {
  workspace: WorkspaceWithRole;
  can: (permission: 'contribute' | 'review' | 'approve' | 'admin') => boolean;
  go: (view: View, focus?: Record<string, string>) => void;
  focus: Record<string, string>;
  /** Optional integrations that are switched on for this installation. */
  features: { teamworkGraph: boolean };
  reloadWorkspace: () => void;
  accountId: string | null;
}

const RANK: Record<Role, number> = { viewer: 0, contributor: 1, reviewer: 2, approver: 3, admin: 4 };
const NEED = { contribute: 1, review: 2, approve: 3, admin: 4 } as const;

/** UI affordance only. The backend enforces every permission again. */
export const roleAllows = (role: Role, permission: keyof typeof NEED): boolean => RANK[role] >= NEED[permission];





