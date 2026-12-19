import { describe, expect, it } from 'vitest';
import { classifyPolarity, extractAssumptionCandidates, extractEvidenceCandidates } from '../../src/domain/discovery';
import { fingerprint, jaccard, stem, tokenize } from '../../src/domain/text';

const source = (text: string, title = 'Status') => ({ provider: 'confluence' as const, objectId: '1', title, version: '1', canonicalUrl: 'https://x', text });

describe('discovery refinements driven by the dataset packs', () => {
  it('stems common endings so "renewal" and "renewed" match, without touching numbers or short words', () => {
    expect(stem('renewal')).toBe(stem('renewed'));
    expect(stem('delivered')).toBe(stem('delivering'));
    expect(stem('10')).toBe('10');
    expect(stem('plan')).toBe('plan');
    expect(jaccard(tokenize('contract will be renewed'), tokenize('renewal agreed'))).toBeGreaterThan(0);
  });

  it('keeps statements that differ only in a date distinct after stemming', () => {
    expect(fingerprint('Supplier delivers by 10 December')).not.toBe(fingerprint('Supplier delivers by 20 December'));
  });

  it('recognises intention and reliance wording as assumption cues', () => {
    expect(extractAssumptionCandidates(source('We plan to renew the contract before then. The plan relies on this team size.')).map(c => c.statement)).toEqual(['We plan to renew the contract before then.', 'The plan relies on this team size.']);
  });

  it('adds wider polarity cues but still marks genuinely mixed wording unknown', () => {
    expect(classifyPolarity('The vendor committed to the date and funding is approved.')).toBe('supports');
    expect(classifyPolarity('The board deferred the budget to March.')).toBe('contradicts');
    expect(classifyPolarity('Both engineers were reassigned.')).toBe('contradicts');
    expect(classifyPolarity('Delivery confirmed but delayed again')).toBe('unknown');
    expect(classifyPolarity('The kitchen rota is updated each Monday.')).toBe('contextual');
  });

  it('does not treat the document title as evidence', () => {
    const a = [{ id: 'a1', title: 'Renew logistics platform contract', statement: 'The logistics platform contract will be renewed by 30 June.' }];
    const out = extractEvidenceCandidates(source('Renew logistics platform contract. Legal blocked the logistics platform contract clause.', 'Renew logistics platform contract'), a);
    expect(out.map(c => c.excerpt)).toEqual(['Legal blocked the logistics platform contract clause.']);
  });
});
