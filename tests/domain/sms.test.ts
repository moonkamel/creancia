import { describe, expect, it } from 'vitest';
import { isBusinessDay, isHoliday } from '@/domain/business-days';
import { SMS_LENGTH, smsAllowedAt, smsSender, smsText } from '@/domain/sms';

const data = { orgName: 'Atelier Vert', number: 'F-1001', outstanding: 480000, dueDate: '2026-10-01', url: 'https://app.creancia.fr/s/AbCdEf123456' };

describe('SMS', () => {
  it('tient en un seul message, sans caractère coûteux', () => {
    expect(smsText(data)).toBe('Atelier Vert : facture F-1001, 4 800,00 EUR echue le 01/10/2026. Regler ou nous repondre : https://app.creancia.fr/s/AbCdEf123456');
    const long = smsText({ ...data, orgName: 'Société Générale d’Électricité Œuvrière et de Plomberie du Grand Ouest', number: 'FAC-2026-000123' });
    expect(long.length).toBeLessThanOrEqual(SMS_LENGTH);
    expect(long).toMatch(/^[\x20-\x7e]+$/);
    expect(long).toContain('FAC-2026-000123');
    expect(long.endsWith(data.url)).toBe(true);
  });
  it('expéditeur', () => {
    expect(smsSender('Électricité Léa & Fils')).toBe('Electricite');
    expect(smsSender('3 7')).toBe('Creancia');
  });
  it.each([
    ['2026-11-16T09:00:00Z', true], ['2026-11-16T08:59:00Z', false], ['2026-11-16T17:00:00Z', false], ['2026-11-15T10:00:00Z', false], ['2026-11-14T10:00:00Z', false],
    ['2026-11-11T10:00:00Z', false], ['2026-07-15T08:00:00Z', true],
  ])('%s → %s', (d, ok) => expect(smsAllowedAt(new Date(d))).toBe(ok));
  it('jours fériés mobiles', () => {
    expect(['2026-04-06', '2026-05-14', '2026-05-25', '2027-03-29'].every(isHoliday)).toBe(true);
    expect(isBusinessDay('2026-04-07')).toBe(true);
  });
});
