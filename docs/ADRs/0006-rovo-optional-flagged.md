# ADR-0006: Rovo is optional and off by default

## Status
Accepted.

## Decision
The `rovo:agent` and eight `action` modules are in the manifest. Handlers return `APP_CONFIGURATION_REQUIRED` unless the app variable `ASMPT0_FEATURE_ROVO` is `true`. Seven tools are read-only and go through the same permission-checked services as the UI; the user comes from the Forge context, never from model inputs. The eighth (`propose-intervention`, verb CREATE) only records an `awaiting_approval` proposal. There is no approve, execute, invalidate or graph-edit tool. Document text is returned under `untrustedContent`.

## Consequences
The agent cannot cause an external write. Unverified: whether an install on a site without Rovo succeeds. Fallback: delete the two module blocks and the eight function entries.
