import '../test-guard';
import { describe, expect, test } from 'bun:test';
import { parsePlanLimitOverrides } from './entitlements';
import { calculateFreeTakeoutUpperBound, FREE_RESTORE_ENVELOPE_BYTES } from './free-takeout-budget';

describe('Free takeout serialization budget', () => {
  test('the complete cap-valid Free JSON shape fits the 90 MiB restore envelope', () => {
    const proof = calculateFreeTakeoutUpperBound(parsePlanLimitOverrides(undefined).free);

    // This is deliberately much larger than raw learner text: the serialized
    // witness includes every field name and comma, 128-byte hostile primary +
    // foreign ids, all 20 senses and 50 related forms per accepted entry,
    // timestamps/numbers/languages, and worst-case 2x JSON string escaping.
    expect(proof.counts.clozeSentences).toBe(25_000);
    expect(proof.counts.acceptedDictionaryEntries).toBe(1_000);
    expect(proof.counts.learnerEvents).toBe(50);
    expect(proof.structureAndMetadataBytes).toBeGreaterThan(50 * 1024 * 1024);
    expect(proof.escapedLearnerTextBytes).toBeGreaterThan(35 * 1024 * 1024);
    // Grows by ~466 bytes per language pack (the witness enumerates them), so
    // this constant moves with every pack that lands. It also moves with every
    // settings key, by that key's value ceiling times the escape factor.
    expect(proof.totalBytes).toBe(93_367_157);
    expect(proof.totalBytes).toBeLessThanOrEqual(FREE_RESTORE_ENVELOPE_BYTES);
    // The gloss language of each accepted entry adds 22 KB (#584), which takes the margin
    // under 1 MiB. #679 chose 1 MB as the new line. The envelope itself does not change.
    expect(FREE_RESTORE_ENVELOPE_BYTES - proof.totalBytes).toBeGreaterThan(1_000_000);
  });
});
