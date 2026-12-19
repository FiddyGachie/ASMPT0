import { randomUUID } from 'node:crypto';
import type { AtlassianPorts } from '../ports/atlassian';
import type { Repository } from '../ports/repository';

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface Features {
  /** Optional capabilities. The core product never depends on these. */
  rovo: boolean;
  teamworkGraph: boolean;
  mcp: boolean;
}

export interface Ctx {
  repo: Repository;
  ports: AtlassianPorts;
  accountId: string;
  installationId: string;
  /** Atlassian site (cloud) ID from the Forge context. Used only to build ARIs. Null when the context lacks it. */
  siteId: string | null;
  correlationId: string;
  now: () => Date;
  newId: (prefix: string) => string;
  log: Logger;
  features: Features;
}

export const defaultIds = (prefix: string): string => `${prefix}_${randomUUID()}`;

export const iso = (ctx: Pick<Ctx, 'now'>): string => ctx.now().toISOString();

export const FEATURES_OFF: Features = { rovo: false, teamworkGraph: false, mcp: false };

export const silentLogger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };


