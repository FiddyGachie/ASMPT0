export const LABEL: string;
export interface PlanStep {
  action: string;
  logical: string;
  method?: string;
  path?: string;
  body?: Record<string, unknown>;
  needsCurrent?: string[];
  note?: string;
}
export function loadPackFile(id: string, root?: string): Record<string, unknown> & { id: string; title: string; status: string };
export function buildPlan(pack: unknown, options?: { phase?: 'baseline' | 'change'; jiraProject?: string; confluenceSpace?: string }): PlanStep[];
export function describePlan(pack: unknown, steps: PlanStep[]): string;
