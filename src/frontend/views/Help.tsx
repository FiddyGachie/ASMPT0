import { useEffect, useState, type ReactNode } from "react";


interface Section {
  id: string;
  title: string;
  body: ReactNode;
}

const SECTIONS: Section[] = [
  {
    id: "start",
    title: "Getting started",
    body: (
      <>
        <p>
          ASMPT0 records the assumptions behind programme decisions, attaches
          reviewed evidence, and shows which commitments and work may be exposed
          when that evidence changes.
        </p>
        <ol>
          <li>
            <strong>Create a workspace</strong> for a programme or portfolio.
            You become its admin.
          </li>
          <li>
            <strong>Connect sources</strong> (Workspaces): the Jira projects and
            Confluence spaces to read. Press Sync now.
          </li>
          <li>
            <strong>Record an assumption</strong> (Assumptions), for example
            "The supplier will deliver the migration API by 10 December."
          </li>
          <li>
            <strong>Add evidence</strong> from a Jira issue, a Confluence page
            or a note. Evidence starts unreviewed.
          </li>
          <li>
            <strong>Review evidence</strong> (Evidence Review). Verified
            contradicting evidence challenges the assumption.
          </li>
          <li>
            <strong>Link work</strong> (Relationship Explorer): connect the
            assumption to milestones, commitments and Jira work, then review the
            links.
          </li>
          <li>
            <strong>Investigate</strong>, confirm or dismiss each path, and
            propose a Jira follow-up.
          </li>
          <li>
            <strong>Approve and execute</strong> it (Interventions). Audit Trail
            records every step.
          </li>
        </ol>
        <p>
          To explore with no real data, install the synthetic demo from
          Settings.
        </p>
      </>
    ),
  },
  {
    id: "roles",
    title: "Roles",
    body: (
      <table>
        <thead>
          <tr>
            <th>Role</th>
            <th>Can do</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Viewer</td>
            <td>Read everything the workspace holds.</td>
          </tr>
          <tr>
            <td>Contributor</td>
            <td>
              Add assumptions, evidence, nodes and relationship proposals. Run
              sync, discovery and investigations. Propose Jira follow-ups.
            </td>
          </tr>
          <tr>
            <td>Reviewer</td>
            <td>
              Verify or reject evidence, review relationships, decide lifecycle
              changes, accept candidates, decide on paths.
            </td>
          </tr>
          <tr>
            <td>Approver</td>
            <td>Approve, reject and execute Jira interventions.</td>
          </tr>
          <tr>
            <td>Admin</td>
            <td>
              Manage members, connect and disconnect sources, export and delete
              the workspace.
            </td>
          </tr>
        </tbody>
      </table>
    ),
  },
  {
    id: "sources",
    title: "Sources and sync",
    body: (
      <>
        <p>
          Only the projects and spaces an admin connects are read, using the
          permissions of the person who presses Sync. If you cannot see an issue
          or page in Jira or Confluence, you cannot attach it, discover from it
          or see its cached excerpt here.
        </p>
        <ul>
          <li>
            Each sync reads a few pages and saves a checkpoint. If it says more
            pages remain, press Sync again.
          </li>
          <li>
            Changes arrive by events and an hourly check, and either can be late
            or missed. Always look at <em>Last successful sync</em>.
          </li>
          <li>
            Health: <em>Healthy</em>, <em>Degraded</em> (throttled or down, try
            again), <em>Access lost</em> (permission problem), <em>Never synced</em>.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "lifecycle",
    title: "Assumption lifecycle",
    body: (
      <>
        <ul>
          <li>
            <strong>Candidate</strong>: recorded or discovered, not yet
            accepted.
          </li>
          <li>
            <strong>Active</strong>: accepted by a reviewer.
          </li>
          <li>
            <strong>Challenged</strong>: verified contradicting evidence exists
            (also when support and contradiction are both verified). Set
            automatically.
          </li>
          <li>
            <strong>Invalidated</strong> and <strong>Reinstated</strong>:
            human decisions only, with a rationale.
          </li>
          <li>
            <strong>Retired</strong>: kept for audit, excluded from active
            counts, cannot change again.
          </li>
        </ul>
        <p>
          The assessment shown on an assumption is calculated by rules, not by
          AI. Both supporting and contradicting evidence are always shown. If
          all verified evidence is stale, the assumption is flagged for review,
          never invalidated.
        </p>
      </>
    ),
  },
  {
    id: "evidence",
    title: "Evidence, review and freshness",
    body: (
      <>
        <p>
          Evidence has a <strong>polarity</strong> (supports, contradicts,
          contextual, unknown), a <strong>review state</strong> (unreviewed,
          verified, rejected, superseded) and a <strong>freshness</strong>.
        </p>
        <ul>
          <li>
            Only verified evidence counts. Rejected and superseded evidence is
            excluded.
          </li>
          <li>
            <strong>Stale</strong>: the source changed since capture. Use{" "}
            <em>Show source diff</em> and <em>Re-check source</em>.
          </li>
          <li>
            <strong>Access lost</strong> or <strong>Source deleted</strong>: the
            cached excerpt is hidden. This is not proof that the assumption is
            false.
          </li>
          <li>
            "Contains instruction-like text" means the source text tries to
            instruct a reader or tool. It is treated as data only. Look before
            accepting.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "discovery",
    title: "Discovery",
    body: (
      <p>
        Run discovery from Assumptions after a sync. It uses fixed rules (not an
        AI model) to find sentences that look like assumptions and sentences
        that relate to your active assumptions, and it records the exact
        location in the source. Results are candidates and unreviewed evidence.
        It will miss things and can misjudge polarity. On informal test documents it found about 40% of what a person would pick up, and it largely misses changes expressed as numbers (for example 6 weeks becoming 11). A reviewer must read the sources and decide.
        Candidates can be accepted, dismissed or merged into an existing
        assumption.
      </p>
    ),
  },
  {
    id: "relationships",
    title: "Relationships",
    body: (
      <>
        <p>
          A relationship connects two records, for example assumption{" "}
          <em>constrains</em> milestone, or milestone <em>depends on</em>{" "}
          milestone. Each type allows only certain record types.
        </p>
        <ul>
          <li>
            <strong>Proposed</strong> relationships do nothing until reviewed.
          </li>
          <li>
            A reviewer marks one <strong>verified</strong> (confirmed
            dependency), <strong>inferred</strong> (plausible, not verified) or
            rejected. Your review is recorded as its provenance.
          </li>
          <li>
            Some types (informs, owned by, supported by, contradicted by,
            supersedes) are context only and never carry impact.
          </li>
          <li>Retract a relationship to remove it from path calculations.</li>
        </ul>
      </>
    ),
  },
  {
    id: "paths",
    title: "Paths: confirmed vs possible",
    body: (
      <>
        <p>
          Paths are calculated by code from reviewed relationships. Nothing
          estimates or guesses them.
        </p>
        <ul>
          <li>
            <strong>Confirmed recorded dependency</strong>: every relationship
            on the path is verified.
          </li>
          <li>
            <strong>Possible exposure</strong>: at least one relationship is
            inferred.
          </li>
          <li>
            <strong>Direct</strong> means one step. <strong>Indirect</strong>{" "}
            shows how many.
          </li>
          <li>
            "No recorded dependency paths" means exposure is unknown, not
            absent.
          </li>
          <li>
            A truncation notice means a depth or size limit was reached and
            results may be incomplete.
          </li>
        </ul>
        <p>
          A path shows what is recorded as linked. It does not prove that one
          thing caused another.
        </p>
      </>
    ),
  },
  {
    id: "investigations",
    title: "Investigations",
    body: (
      <p>
        An investigation freezes the assessment and the paths at that moment,
        lists unresolved questions (unreviewed or stale evidence, inferred links,
        limits reached) and suggests follow-ups. Confirm or dismiss every path
        with a rationale, then close it. Source changes open one automatically
        when linked verified evidence changes.
      </p>
    ),
  },
  {
    id: "twg",
    title: "Teamwork Graph suggestions (optional)",
    body: (
      <>
        <p>
          When this is switched on (Settings shows its status), the Relationship
          Explorer can ask Atlassian&apos;s Teamwork Graph, a Forge Preview
          feature, how a synced Jira issue or Confluence page is connected to
          other work. It runs as you, so you only see what you can already see.
        </p>
        <ul>
          <li>
            Jira issues: blocks, blocked by, child and parent links become
            suggested relationships. Page links become context-only
            relationships.
          </li>
          <li>
            Only objects that are also in your synced sources can be linked.
            Others are listed as unusable. Sync their project or space first.
          </li>
          <li>
            Choosing <em>Propose selected</em> only records proposals, marked
            &quot;Suggested by Teamwork Graph&quot;. A reviewer verifies, accepts as
            inferred, or rejects each one. Until then they do not affect paths.
          </li>
          <li>
            An empty result can also mean a site admin did not grant the
            Teamwork Graph scopes. The app cannot tell the difference.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "interventions",
    title: "Interventions (Jira follow-ups)",
    body: (
      <ol>
        <li>
          A contributor proposes a follow-up for a connected Jira project. This
          only records the proposal.
        </li>
        <li>An approver reads the exact preview and approves or rejects it.</li>
        <li>
          An approver chooses <em>Execute in Jira</em>. Your permission to create
          issues is checked at that moment.
        </li>
        <li>
          The issue is created once. If it fails, it stays failed. Check Jira
          before proposing again, because the outcome of a failed request can be
          unknown.
        </li>
      </ol>
    ),
  },
  {
    id: "audit",
    title: "Audit trail",
    body: (
      <p>
        Every change is recorded with the actor, action, record, version change,
        rationale and a correlation ID. System actions (automatic challenge,
        events) are labelled System. Quote the correlation ID or the reference
        shown in an error when asking for support.
      </p>
    ),
  },
  {
    id: "settings",
    title: "Settings, export and deletion",
    body: (
      <p>
        Settings lists the permissions the app requests and why, which optional
        features are on, and known limitations. Admins can export a workspace as
        JSON and delete it after typing its name. Only short excerpts and
        references are stored, not whole documents.
      </p>
    ),
  },
  {
    id: "demo",
    title: "Synthetic demo",
    body: (
      <p>
        The demo is an isolated workspace marked "SYNTHETIC DEMO DATA". Install
        or reset it in Settings. Reset removes only the demo. Jira follow-ups
        created from it are prefixed [SYNTHETIC DEMO].
      </p>
    ),
  },
  {
    id: "faq",
    title: "Troubleshooting",
    body: (
      <dl>
        <dt>I see "Not available".</dt>
        <dd>
          You are not a member of that workspace, or it no longer exists. Ask an
          admin to add you.
        </dd>
        <dt>A button is missing.</dt>
        <dd>Your role does not allow the action. See Roles.</dd>
        <dt>Evidence content is hidden.</dt>
        <dd>
          You cannot access the source, access could not be confirmed, or access
          was lost. Check your permission in Jira or Confluence.
        </dd>
        <dt>Sync says "Degraded".</dt>
        <dd>
          The source was rate limiting or unavailable. Wait and sync again; it
          resumes where it stopped.
        </dd>
        <dt>"The record changed. Reload and retry."</dt>
        <dd>
          Someone else edited it, or the edit is still saving. Reload the list
          and retry.
        </dd>
        <dt>An intervention shows Failed.</dt>
        <dd>
          It is final. Check Jira for a duplicate, then propose a new one if
          needed.
        </dd>
      </dl>
    ),
  },
  {
    id: "glossary",
    title: "Glossary",
    body: (
      <dl>
        <dt>Provenance</dt>
        <dd>
          Where a finding comes from: source, object, version, link, excerpt
          location, capture time and reviewer.
        </dd>
        <dt>Recorded dependency path</dt>
        <dd>A chain of reviewed relationships from one record to another.</dd>
        <dt>Possible exposure</dt>
        <dd>A path that includes at least one inferred relationship.</dd>
        <dt>Candidate</dt>
        <dd>A proposed record that nobody has accepted yet.</dd>
        <dt>Correlation ID</dt>
        <dd>
          An identifier that ties an on-screen action to its log lines and audit
          events.
        </dd>
      </dl>
    ),
  },
];

export function HelpView({ anchor }: { anchor?: string }): ReactNode {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const shown = SECTIONS.filter(
    (s) =>
      !q ||
      s.title.toLowerCase().includes(q) ||
      textOf(s.body).toLowerCase().includes(q),
  );
  useEffect(() => {

    if (!anchor) return;
    const el = document.getElementById(`help-${anchor}`);
    el?.scrollIntoView?.({ block: "start" });
    el?.focus();
  }, [anchor]);
  return (
    <div className="helpview">
      <nav className="card" aria-label="Help contents">
        <label className="field">
          <span>Search help</span>
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="For example: stale, approve, roles"
          />
        </label>
        <ul className="plain">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#help-${s.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  setFilter("");
                  window.setTimeout(() => {
                    const el = document.getElementById(`help-${s.id}`);
                    el?.scrollIntoView?.({ block: "start" });
                    el?.focus();
                  }, 0);
                }}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {shown.length === 0 ? (
        <section className="card" role="status">
          <p>No help topic matches "{filter}". Try a shorter word.</p>
        </section>
      ) : (
        shown.map((s) => (
          <section key={s.id} className="card" aria-labelledby={`help-${s.id}`}>
            <h2 id={`help-${s.id}`} tabIndex={-1}>
              {s.title}
            </h2>
            {s.body}
          </section>
        ))
      )}
    </div>
  );
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && "props" in node)
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
}




