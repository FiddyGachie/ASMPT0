import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { View } from "./types";

export interface HelpTopic {
  title: string;
  short: string;
  /** Anchor id in the Help guide. */
  guide: string;
}

/** Single source of truth for contextual help and the guide's concept section. */
export const TOPICS: Record<string, HelpTopic> = {
  overview: {
    title: "Overview",
    short:
      "Counts are computed from this workspace's records only. Select a tile to open the matching list. Zero means nothing is recorded, not that all is well.",
    guide: "start",
  },
  workspaces: {
    title: "Workspaces and sources",
    short:
      "A workspace is a programme or portfolio. Connect only the Jira projects and Confluence spaces you want read. Syncs read as the person who runs them.",
    guide: "sources",
  },
  assumptions: {
    title: "Assumptions",
    short:
      "An assumption is a testable statement that decisions rely on. New ones start as candidates until a reviewer accepts them.",
    guide: "lifecycle",
  },
  lifecycle: {
    title: "Lifecycle",
    short:
      "Candidate, Active, Challenged, Invalidated, Reinstated, Retired. Verified contradicting evidence moves Active to Challenged automatically. Invalidating or reinstating is always a human decision.",
    guide: "lifecycle",
  },
  discovery: {
    title: "Discovery",
    short:
      "Scans synced sources you can read for assumption-like sentences and related evidence. It only creates candidates and unreviewed evidence. Nothing becomes active or verified without a reviewer.",
    guide: "discovery",
  },
  evidence: {
    title: "Evidence review",
    short:
      "Unreviewed evidence never changes an assumption. Verify, reject or supersede it with a rationale. Freshness (current, stale, access lost) says whether the source changed, not whether the evidence is true.",
    guide: "evidence",
  },
  freshness: {
    title: "Freshness",
    short:
      "Current: source unchanged since capture. Stale: the source changed, so re-check it. Access lost: a permission check failed. Source deleted: the page was trashed or deleted. None of these prove the assumption is false.",
    guide: "evidence",
  },
  investigations: {
    title: "Investigations",
    short:
      "A snapshot of an assumption's assessment and every recorded dependency path from it. Confirm or dismiss each path with a rationale, then close the investigation.",
    guide: "investigations",
  },
  paths: {
    title: "Confirmed vs possible",
    short:
      "Confirmed recorded dependency: every relationship on the path was verified. Possible exposure: at least one is inferred. A path shows what is recorded as linked. It does not prove causation.",
    guide: "paths",
  },
  explorer: {
    title: "Relationship Explorer",
    short:
      "Propose relationships between assumptions, milestones, commitments and work. Only reviewed, active relationships take part in path calculation. The table is the full, accessible view of every path.",
    guide: "relationships",
  },
  interventions: {
    title: "Interventions",
    short:
      "Nothing is created in Jira until an approver approves this exact preview and then executes it. Your Jira permission is checked again at that moment, and a failed action stays failed.",
    guide: "interventions",
  },
  audit: {
    title: "Audit trail",
    short:
      "A read-only, newest-first record of changes with who, what, why and a correlation ID. It holds no source content or credentials.",
    guide: "audit",
  },
  settings: {
    title: "Settings",
    short:
      "Shows which optional features are on, the permissions the app requests and why, data export and deletion, and the synthetic demo.",
    guide: "settings",
  },
  twg: {
    title: "Teamwork Graph suggestions",
    short:
      "Preview feature. Asks Atlassian's Teamwork Graph, as you, which Jira issues are blocked by, blocking, parent of or child of a synced issue, and which pages a page links to. Results become proposals only. A reviewer must verify each one.",
    guide: "twg",
  },
  roles: {
    title: "Roles",
    short:
      "Viewer reads. Contributor adds and proposes. Reviewer verifies and decides. Approver approves and executes Jira actions. Admin manages members and sources. The server checks your role on every action.",
    guide: "roles",
  },
  demo: {
    title: "Synthetic demo",
    short:
      "An isolated, labelled namespace. Its results are calculated by the same code as live data. Reset removes only the demo.",
    guide: "demo",
  },
};

interface HelpNav {
  openGuide: (anchor: string) => void;
}
export const HelpNavContext = createContext<HelpNav>({ openGuide: () => undefined });

/**
 * Small "?" button that toggles an inline explanation. Keyboard operable, closes on Escape or outside click,
 * and never traps focus (it is a disclosure, not a modal).
 */
export function HelpTip({ topic }: { topic: keyof typeof TOPICS }): ReactNode {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const nav = useContext(HelpNavContext);
  const t = TOPICS[topic];
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);
  if (!t) return null;
  return (
    <span className="helptip" ref={ref}>
      <button
        type="button"
        className="helpbtn"
        aria-label={`Help: ${t.title}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>
      {open ? (
        <span id={id} className="helppop" role="note">
          <strong>{t.title}</strong>
          <span>{t.short}</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              setOpen(false);
              nav.openGuide(t.guide);
            }}
          >
            Read the full guide
          </button>
        </span>
      ) : null}
    </span>
  );
}

export const VIEW_TOPIC: Record<View, keyof typeof TOPICS> = {
  overview: "overview",
  workspaces: "workspaces",
  assumptions: "assumptions",
  evidence: "evidence",
  investigations: "investigations",
  explorer: "explorer",
  interventions: "interventions",
  audit: "audit",
  settings: "settings",
  help: "overview",
};

