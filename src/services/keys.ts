/** Single source of truth for storage keys. Workspace-owned records live under `ws:{workspaceId}:`. */
export const K = {
  workspace: (id: string) => `workspace:${id}`,
  workspacePrefix: 'workspace:',
  membership: (accountId: string, workspaceId: string) => `member:${accountId}:${workspaceId}`,
  membershipPrefix: (accountId: string) => `member:${accountId}:`,
  ws: (w: string) => `ws:${w}:`,
  assumption: (w: string, id: string) => `ws:${w}:assumption:${id}`,
  assumptionPrefix: (w: string) => `ws:${w}:assumption:`,
  evidence: (w: string, id: string) => `ws:${w}:evidence:${id}`,
  evidencePrefix: (w: string) => `ws:${w}:evidence:`,
  evidenceLink: (w: string, assumptionId: string, evidenceId: string) => `ws:${w}:evlink:${assumptionId}:${evidenceId}`,
  evidenceLinkPrefix: (w: string, assumptionId: string) => `ws:${w}:evlink:${assumptionId}:`,
  evidenceBySource: (w: string, provider: string, objectId: string, evidenceId: string) => `ws:${w}:evsrc:${provider}:${objectId}:${evidenceId}`,
  evidenceBySourcePrefix: (w: string, provider: string, objectId: string) => `ws:${w}:evsrc:${provider}:${objectId}:`,
  node: (w: string, id: string) => `ws:${w}:node:${id}`,
  nodePrefix: (w: string) => `ws:${w}:node:`,
  workItem: (w: string, provider: string, objectId: string) => `ws:${w}:workitem:${provider}:${objectId}`,
  workItemPrefix: (w: string) => `ws:${w}:workitem:`,
  relationship: (w: string, id: string) => `ws:${w}:rel:${id}`,
  relationshipPrefix: (w: string) => `ws:${w}:rel:`,
  investigation: (w: string, id: string) => `ws:${w}:inv:${id}`,
  investigationPrefix: (w: string) => `ws:${w}:inv:`,
  intervention: (w: string, id: string) => `ws:${w}:int:${id}`,
  interventionPrefix: (w: string) => `ws:${w}:int:`,
  source: (w: string, id: string) => `ws:${w}:src:${id}`,
  sourcePrefix: (w: string) => `ws:${w}:src:`,
  sourceLookup: (provider: string, containerKey: string, w: string) => `srcidx:${provider}:${containerKey}:${w}`,
  sourceLookupPrefix: (provider: string, containerKey: string) => `srcidx:${provider}:${containerKey}:`,
  job: (w: string, id: string) => `ws:${w}:job:${id}`,
  jobPrefix: (w: string) => `ws:${w}:job:`,
  change: (w: string, stamp: string, id: string) => `ws:${w}:change:${stamp}:${id}`,
  changePrefix: (w: string) => `ws:${w}:change:`,
  audit: (w: string, invertedStamp: string, id: string) => `ws:${w}:audit:${invertedStamp}:${id}`,
  auditPrefix: (w: string) => `ws:${w}:audit:`,
  fingerprint: (w: string, hash: string) => `ws:${w}:fp:${hash}`,
  dirty: (w: string, provider: string, objectId: string) => `ws:${w}:dirty:${provider}:${objectId}`,
  dirtyPrefix: (w: string) => `ws:${w}:dirty:`,
  idempotency: (hash: string) => `idem:${hash}`,
  event: (id: string) => `evt:${id}`,
  reconcileCursor: 'recon:cursor',
  /** Installation-level audit for events not tied to a workspace. */
  globalAudit: (invertedStamp: string, id: string) => `audit:global:${invertedStamp}:${id}`
};

/** Newest-first ordering under ascending key listing. */
export function invertedStamp(date: Date): string {
  const max = 8_640_000_000_000_000;
  return String(max - date.getTime()).padStart(16, '0');
}
