import { describe, expect, it } from 'vitest';
import { displayPhone, normalizeMobile } from '@/domain/phone';

describe('mobile', () => {
  it.each([
    ['06 12 34 56 78', '+33612345678'], ['0033712345678', '+33712345678'], ['+33 (0)6.12.34.56.78', '+33612345678'], ['0692123456', '+262692123456'],
    ['+596696123456', '+596696123456'], ['01 23 45 67 89', null], ['+32470123456', null], ['', null], [null, null], ['061234567', null],
  ])('%s → %s', (raw, expected) => expect(normalizeMobile(raw)).toBe(expected));
  it('affichage', () => expect(displayPhone('+33612345678')).toBe('06 12 34 56 78'));
});
