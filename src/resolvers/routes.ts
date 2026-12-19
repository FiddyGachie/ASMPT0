import * as assumptions from "../services/assumptionService";
import * as dashboard from "../services/dashboardService";
import * as demo from "../services/demoService";
import * as discovery from "../services/discoveryService";
import * as evidence from "../services/evidenceService";
import * as graph from "../services/graphService";
import * as interventions from "../services/interventionService";
import * as investigations from "../services/investigationService";
import * as sources from "../services/sourceService";
import * as twg from "../services/teamworkGraphService";
import * as workspaces from "../services/workspaceService";
import type { Ctx } from "../services/context";

export type RouteFn = (ctx: Ctx, payload: unknown) => Promise<unknown>;

/** Resolver names follow API_CONTRACTS.md. Each entry is a thin delegate to a service. */
export const ROUTES: Readonly<Record<string, RouteFn>> = {
  "workspace.list": workspaces.listWorkspaces,
  "workspace.get": workspaces.getWorkspace,
  "workspace.create": workspaces.createWorkspace,
  "workspace.update": workspaces.updateWorkspace,
  "workspace.setMember": workspaces.setMember,
  "workspace.export": workspaces.exportWorkspace,
  "workspace.delete": workspaces.deleteWorkspace,
  "dashboard.getSummary": dashboard.getSummary,
  "source.search": sources.searchContainers,
  "source.connect": sources.connectSource,
  "source.disconnect": sources.disconnectSource,
  "source.listStatus": sources.listSources,
  "source.sync": sources.syncSource,
  "assumption.list": assumptions.listAssumptions,
  "assumption.get": assumptions.getAssumption,
  "assumption.create": assumptions.createAssumption,
  "assumption.update": assumptions.updateAssumption,
  "assumption.transition": assumptions.transitionAssumption,
  "candidate.decide": assumptions.decideCandidate,
  "candidate.merge": discovery.mergeCandidate,
  "discovery.start": discovery.startDiscovery,
  "evidence.list": evidence.listEvidence,
  "evidence.create": evidence.createEvidence,
  "evidence.review": evidence.reviewEvidence,
  "evidence.recheck": evidence.recheckEvidence,
  "evidence.diff": evidence.diffEvidence,
  "twg.suggest": twg.suggest,
  "twg.propose": twg.proposeFromSuggestions,
  "twg.goalExposure": twg.goalExposure,
  "twg.accountabilityChain": twg.accountabilityChain,
  "twg.focusAreaChildren": (ctx, payload) => {
    const input =
      typeof payload === "object" && payload !== null
        ? (payload as Record<string, unknown>)
        : {};
    const focusAreaAri =
      typeof input.focusAreaAri === "string" ? input.focusAreaAri : "";
    return twg.focusAreaChildrenQuery(ctx, focusAreaAri);
  },
  "node.create": graph.createNode,
  "node.list": graph.listNodes,
  "relationship.propose": graph.proposeRelationship,
  "relationship.review": graph.reviewRelationship,
  "relationship.retract": graph.retractRelationship,
  "relationship.list": graph.listRelationships,
  "graph.explore": graph.explore,
  "investigation.start": investigations.startInvestigation,
  "investigation.list": investigations.listInvestigations,
  "investigation.get": investigations.getInvestigation,
  "investigation.reviewPath": investigations.reviewPath,
  "investigation.close": investigations.closeInvestigation,
  "intervention.propose": interventions.proposeIntervention,
  "intervention.list": interventions.listInterventions,
  "intervention.decide": interventions.decideIntervention,
  "intervention.execute": interventions.executeIntervention,
  "audit.list": dashboard.listAudit,
  "demo.install": demo.installDemo,
  "demo.reset": demo.resetDemo,
};
