# ADR-0005: Rule-based discovery (heuristic_v1), not an LLM

## Status
Accepted.

## Context
The pack allows AI proposals but requires deterministic code to own state and forbids unverified AI output being trusted. A Forge-hosted LLM is not verified as available in all tenants, and cannot be tested here.

## Decision
Discovery uses deterministic sentence splitting, cue patterns, token overlap (Jaccard >= 0.2) and polarity cue lists. Output is candidates only: candidate-state assumptions and `unreviewed` evidence with exact locators, content hash and fingerprint-based deduplication. Instruction-like text taints every candidate from that source (`suspectedInjection`). Accept, dismiss and merge require a reviewer.

## Consequences
It misses implicit assumptions and can misclassify polarity (ambiguous text is marked `unknown`). The same candidate contract (schema-validated, reviewed, never auto-activated) is what an LLM extractor would have to meet.

## Measured quality on held-out packs

Recall 40%, precision 67%, polarity 50% on four packs written before the first run (`datasets/HELDOUT_FIRST_RUN.md`). Cue-word rules do not see numeric contradictions or plain dependencies.

## Update after the dataset packs

Running nine scenario packs (`datasets/`) led to wider cue lists (plan to, relies on, committed to, deferred, reassigned, brought forward, on hold), a light suffix stemmer in token matching, skipping bare document titles, and not re-suggesting evidence already recorded for the same assumption and source. These changes were made while looking at the same AI-drafted packs, so measured scores are optimistic until the packs are human-reviewed and some are held out.
