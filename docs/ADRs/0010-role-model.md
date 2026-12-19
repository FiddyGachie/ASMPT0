# ADR-0010: Workspace roles

## Status
Accepted.

## Decision
Roles per workspace: viewer < contributor < reviewer < approver < admin. Permissions: read, contribute (create, propose, sync, discovery), review (verify evidence, lifecycle, relationship review, path decisions), approve (approve, reject and execute interventions), admin (members, sources, export, delete). The creator is admin. A non-member receives NOT_FOUND, not FORBIDDEN, so workspace existence is not disclosed. The last admin cannot be removed. Roles are rechecked on every call, including at execution time. Installation-wide Atlassian admin status is not used.
