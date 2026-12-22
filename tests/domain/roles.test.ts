import { describe, expect, it } from 'vitest';
import { can } from '@/domain/roles';

describe('droits', () => {
  it.each([
    ['DIRIGEANT', true, true],
    ['COLLABORATEUR', true, false],
    ['COMPTABLE', false, false],
  ] as const)('%s', (role, suivre, decider) => {
    expect([can(role, 'suivre'), can(role, 'decider')]).toEqual([suivre, decider]);
  });
});
