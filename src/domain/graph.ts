import type { ImpactClass, NodeType, VerificationClass } from "./types";

export const GRAPH_POLICY_VERSION = "policy-1";
export const DEFAULT_MAX_DEPTH = 6;
export const HARD_MAX_DEPTH = 6;
export const DEFAULT_MAX_NODES = 500;
export const HARD_MAX_NODES = 2000;
export const MAX_PATHS_PER_TARGET = 3;
export const HARD_MAX_PATHS = 2000;

export interface RelationshipPolicy {
  source: readonly NodeType[];
  target: readonly NodeType[];
  /** Whether the edge carries consequence. Context-only edges never propagate. */
  impactEligible: boolean;
  requiresProvenance: boolean;
  explain: string;
}

/** The relationship policy registry. Edge types are not interchangeable. */
export const RELATIONSHIP_POLICIES: Readonly<
  Record<string, RelationshipPolicy>
> = {
  supported_by: {
    source: ["assumption"],
    target: ["evidence"],
    impactEligible: false,
    requiresProvenance: true,
    explain: "is supported by",
  },
  contradicted_by: {
    source: ["assumption"],
    target: ["evidence"],
    impactEligible: false,
    requiresProvenance: true,
    explain: "is contradicted by",
  },
  supersedes: {
    source: ["evidence"],
    target: ["evidence"],
    impactEligible: false,
    requiresProvenance: false,
    explain: "supersedes",
  },
  owned_by: {
    source: ["assumption"],
    target: ["workstream_team"],
    impactEligible: false,
    requiresProvenance: false,
    explain: "is owned by",
  },
  informs: {
    source: ["decision", "confluence_page"],
    target: ["assumption", "decision"],
    impactEligible: false,
    requiresProvenance: false,
    explain: "informs",
  },
  references: {
    source: ["confluence_page"],
    target: ["confluence_page", "jira_issue"],
    impactEligible: false,
    requiresProvenance: false,
    explain: "links to",
  },
  constrains: {
    source: ["assumption"],
    target: ["milestone", "decision", "commitment", "jira_issue"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "constrains",
  },
  depends_on: {
    source: ["milestone", "decision", "commitment"],
    target: ["milestone", "decision", "commitment", "jira_issue"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "is depended on by",
  },
  commits_to: {
    source: ["commitment", "decision"],
    target: ["milestone", "jira_issue"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "commits to",
  },
  delivered_by: {
    source: ["milestone", "commitment"],
    target: ["jira_issue"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "is delivered by",
  },
  blocks: {
    source: ["jira_issue"],
    target: ["milestone", "jira_issue", "commitment"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "blocks",
  },
  contributes_to: {
    source: ["milestone", "jira_issue"],
    target: ["commitment", "milestone", "jira_issue"],
    impactEligible: true,
    requiresProvenance: true,
    explain: "contributes to",
  },
};

export function validateEdgeTypes(
  relationshipType: string,
  fromType: NodeType,
  toType: NodeType,
): { ok: true } | { ok: false; reason: string } {
  const policy = RELATIONSHIP_POLICIES[relationshipType];
  if (!policy)
    return {
      ok: false,
      reason: `Unknown relationship type "${relationshipType}".`,
    };
  if (!policy.source.includes(fromType))
    return {
      ok: false,
      reason: `${relationshipType} cannot start at a ${fromType}.`,
    };
  if (!policy.target.includes(toType))
    return {
      ok: false,
      reason: `${relationshipType} cannot end at a ${toType}.`,
    };
  return { ok: true };
}

export interface GraphEdge {
  id: string;
  from: string;
  fromType: NodeType;
  to: string;
  toType: NodeType;
  relationshipType: string;
  verificationClass: VerificationClass;
  status: "active" | "retracted";
  reviewState: "proposed" | "reviewed" | "rejected";
  provenanceEvidenceIds: string[];
  /** The human review itself is provenance for a verified or accepted-inferred edge. */
  reviewedBy: string | null;
}

export interface TraversalInput {
  sourceId: string;
  sourceType: NodeType;
  edges: readonly GraphEdge[];
  /** IDs of nodes that exist; edges with missing endpoints are skipped and reported. */
  nodeIds: ReadonlySet<string>;
  maxDepth?: number;
  maxNodes?: number;
  includeInferred?: boolean;
  graphVersion: string;
  policyVersion?: string;
}

export interface TraversalPath {
  id: string;
  targetNodeId: string;
  targetNodeType: NodeType;
  pathNodeIds: string[];
  pathRelationshipIds: string[];
  depth: number;
  impactClass: ImpactClass;
  confidenceClass: "verified_only" | "includes_inferred";
  explanation: string;
  direct: boolean;
}

export interface TraversalResult {
  sourceId: string;
  graphVersion: string;
  policyVersion: string;
  paths: TraversalPath[];
  skipped: {
    invalidTypePair: number;
    missingEndpoint: number;
    inactiveOrUnreviewed: number;
    missingProvenance: number;
    contextOnly: number;
  };
  truncation: {
    truncated: boolean;
    reason: string | null;
    nodeCount: number;
    maxDepth: number;
    maxNodes: number;
  };
}

const clamp = (
  value: number | undefined,
  fallback: number,
  hard: number,
): number => {
  if (value === undefined || !Number.isInteger(value) || value < 1)
    return fallback;
  return Math.min(value, hard);
};

/** Stable hash for deterministic path IDs, independent of Node crypto so the domain stays portable. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Deterministic, bounded, cycle-safe traversal. It only follows persisted, active, reviewed,
 * impact-eligible edges whose endpoints are valid under the policy registry. It never creates
 * edges and never claims causation. Output ordering is stable for identical input.
 */
export function traverse(input: TraversalInput): TraversalResult {
  const maxDepth = clamp(input.maxDepth, DEFAULT_MAX_DEPTH, HARD_MAX_DEPTH);
  const maxNodes = clamp(input.maxNodes, DEFAULT_MAX_NODES, HARD_MAX_NODES);
  const includeInferred = input.includeInferred ?? true;
  const policyVersion = input.policyVersion ?? GRAPH_POLICY_VERSION;
  const skipped = {
    invalidTypePair: 0,
    missingEndpoint: 0,
    inactiveOrUnreviewed: 0,
    missingProvenance: 0,
    contextOnly: 0,
  };
  const seenEdgeIds = new Set<string>();
  const adjacency = new Map<string, GraphEdge[]>();

  const ordered = [...input.edges].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const edge of ordered) {
    if (seenEdgeIds.has(edge.id)) continue; // duplicate edge records
    seenEdgeIds.add(edge.id);
    // Both classes must be active and reviewed. An "inferred" edge is a reviewed edge that a human
    // accepted as plausible but not verified; unreviewed proposals never participate.
    if (edge.status !== "active" || edge.reviewState !== "reviewed") {
      skipped.inactiveOrUnreviewed += 1;
      continue;
    }
    const policy = RELATIONSHIP_POLICIES[edge.relationshipType];
    if (
      !policy ||
      !policy.source.includes(edge.fromType) ||
      !policy.target.includes(edge.toType)
    ) {
      skipped.invalidTypePair += 1;
      continue;
    }
    if (!policy.impactEligible) {
      skipped.contextOnly += 1;
      continue;
    }
    if (!input.nodeIds.has(edge.from) || !input.nodeIds.has(edge.to)) {
      skipped.missingEndpoint += 1;
      continue;
    }
    if (policy.requiresProvenance && edge.provenanceEvidenceIds.length === 0 && !edge.reviewedBy) {
      skipped.missingProvenance += 1;
      continue;
    }
    if (!includeInferred && edge.verificationClass === "inferred") continue;
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge);
    adjacency.set(edge.from, list);
  }

  interface Frontier {
    nodeId: string;
    nodeIds: string[];
    edgeIds: string[];
    inferred: boolean;
  }
  const paths: TraversalPath[] = [];
  const visited = new Set<string>([input.sourceId]);
  const perTarget = new Map<string, number>();
  const edgeById = new Map(ordered.map((edge) => [edge.id, edge]));
  let truncated = false;
  let reason: string | null = null;
  let queue: Frontier[] = [
    {
      nodeId: input.sourceId,
      nodeIds: [input.sourceId],
      edgeIds: [],
      inferred: false,
    },
  ];

  for (let depth = 1; depth <= maxDepth && queue.length > 0; depth += 1) {
    const next: Frontier[] = [];
    for (const current of queue) {
      for (const edge of adjacency.get(current.nodeId) ?? []) {
        if (current.nodeIds.includes(edge.to)) continue; // cycle protection on this path
        const isNewNode = !visited.has(edge.to);
        if (isNewNode && visited.size >= maxNodes) {
          truncated = true;
          reason = "max_nodes";
          continue;
        }
        const taken = perTarget.get(edge.to) ?? 0;
        if (taken >= MAX_PATHS_PER_TARGET) continue; // bounded alternate paths per target
        if (paths.length >= HARD_MAX_PATHS) {
          truncated = true;
          reason = "max_paths";
          continue;
        }
        const nodeIds = [...current.nodeIds, edge.to];
        const edgeIds = [...current.edgeIds, edge.id];
        const inferred =
          current.inferred || edge.verificationClass === "inferred";
        const explanation = edgeIds
          .map((id) => {
            const e = edgeById.get(id);
            const label = e
              ? (RELATIONSHIP_POLICIES[e.relationshipType]?.explain ??
                e.relationshipType)
              : id;
            return e
              ? `${e.from} ${label} ${e.to} [${e.verificationClass}]`
              : id;
          })
          .join(" -> ");
        paths.push({
          id: `path_${fnv1a(edgeIds.join(">"))}`,
          targetNodeId: edge.to,
          targetNodeType: edge.toType,
          pathNodeIds: nodeIds,
          pathRelationshipIds: edgeIds,
          depth,
          impactClass: inferred ? "possible_exposure" : "confirmed_dependency",
          confidenceClass: inferred ? "includes_inferred" : "verified_only",
          explanation: `Recorded dependency path: ${explanation}`,
          direct: depth === 1,
        });
        perTarget.set(edge.to, taken + 1);
        visited.add(edge.to);
        next.push({ nodeId: edge.to, nodeIds, edgeIds, inferred });
      }
    }
    queue = next;
    if (
      depth === maxDepth &&
      queue.length > 0 &&
      [...queue].some((f) =>
        (adjacency.get(f.nodeId) ?? []).some((e) => !f.nodeIds.includes(e.to)),
      )
    ) {
      truncated = true;
      reason = reason ?? "max_depth";
    }
  }

  return {
    sourceId: input.sourceId,
    graphVersion: input.graphVersion,
    policyVersion,
    paths,
    skipped,
    truncation: {
      truncated,
      reason,
      nodeCount: visited.size,
      maxDepth,
      maxNodes,
    },
  };
}

/** Graph version is a hash of the sorted eligible edge identities + versions, so changes are detectable. */
export function computeGraphVersion(
  edges: readonly {
    id: string;
    version: number;
    status: string;
    reviewState: string;
  }[],
): string {
  const material = [...edges]
    .map((e) => `${e.id}:${e.version}:${e.status}:${e.reviewState}`)
    .sort()
    .join("|");
  return `g_${fnv1a(material)}_${edges.length}`;
}



