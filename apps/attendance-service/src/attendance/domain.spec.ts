import { occurrences, resolvePunch } from './schedule.js';
import { day, requireHr } from './input.js';
import type { Actor } from './input.js';
import {
  fingerprint,
  punchInput,
  requestKey,
  UnavailableEvidence,
} from './evidence.js';
import { reviewEligible } from './attendance-writes.js';

const assignment = {
  assignmentId: 1,
  employeeId: 7,
  policyVersionId: 2,
  workTimezone: 'Asia/Jayapura' as const,
  effectiveFrom: '2024-01-01',
  effectiveUntil: null,
  localStart: '22:00:00',
  localEnd: '06:00:00',
  endDayOffset: 1,
  graceMinutes: 7,
};
const asOf = '2024-02-29T17:01:00.123456Z';
describe('local shift occurrences', () => {
  it.each([
    ['Asia/Jakarta', '01'],
    ['Asia/Makassar', '00'],
    ['Asia/Jayapura', '23'],
  ] as const)('08:00 start in %s', (zone, hour) => {
    const [o] = occurrences(
      [
        {
          ...assignment,
          workTimezone: zone,
          localStart: '08:00:00',
          localEnd: '17:00:00',
          endDayOffset: 0,
        },
      ],
      asOf,
    );
    expect(o.workDate).toBe('2024-03-01');
    expect(o.plannedStartUtc).toBe(
      (zone === 'Asia/Jayapura' ? '2024-02-29' : '2024-03-01') +
        'T' +
        hour +
        ':00:00.000000Z',
    );
  });
  it('requires a date when yesterday remains open and today accepts an early arrival', () => {
    const options = occurrences([assignment], asOf);
    expect(() => resolvePunch(options, asOf)).toThrow(/intended/);
    const leap = resolvePunch(options, asOf, '2024-02-29');
    expect(leap.plannedEndUtc).toBe('2024-02-29T21:00:00.000000Z');
    expect(() =>
      resolvePunch(options, leap.plannedEndUtc, '2024-02-29'),
    ).toThrow(/open/);
    expect(() => resolvePunch(options, asOf, '2024-03-02')).toThrow(/open/);
  });
  it('uses inclusive start and exclusive end across the year', () => {
    const a = { ...assignment, effectiveUntil: '2025-01-01' };
    const b = { ...assignment, assignmentId: 2, effectiveFrom: '2025-01-01' };
    const shifts = occurrences([a, b], '2024-12-31T16:00:00.000000Z');
    expect(shifts.map((o) => [o.workDate, o.assignmentId])).toEqual([
      ['2024-12-31', 1],
      ['2025-01-01', 2],
    ]);
    expect(() => day('2025-02-29')).toThrow();
  });
  it('uses the timezone of each work date when overnight shifts overlap a timezone transition', () => {
    const base = { ...assignment, workTimezone: 'Asia/Jakarta' as const };
    const periods = [
      {
        id: 1,
        assignmentId: base.assignmentId,
        workTimezone: 'Asia/Jayapura' as const,
        effectiveFrom: '2024-03-01',
        effectiveUntil: '2024-03-02',
      },
    ];
    const options = occurrences([base], '2024-02-29T15:30:00.000000Z', periods);
    expect(options).toMatchObject([
      {
        workDate: '2024-02-29',
        workTimezone: 'Asia/Jakarta',
        plannedEndUtc: '2024-02-29T23:00:00.000000Z',
      },
      {
        workDate: '2024-03-01',
        workTimezone: 'Asia/Jayapura',
        plannedStartUtc: '2024-03-01T13:00:00.000000Z',
      },
    ]);
    expect(
      occurrences([base], '2024-03-01T16:00:00.000000Z', periods).map(
        (o) => o.workDate,
      ),
    ).toEqual(['2024-03-01']);
    expect(
      occurrences([base], '2024-03-01T17:00:00.000000Z', periods),
    ).toMatchObject([
      { workDate: '2024-03-01', workTimezone: 'Asia/Jayapura' },
      { workDate: '2024-03-02', workTimezone: 'Asia/Jakarta' },
    ]);
  });
});
describe('receipt and review contract', () => {
  const b = Buffer.from('synthetic');
  it('canonicalizes semantic fields, hashes actual bytes and rejects extra claims', () => {
    const a = punchInput('CHECK_OUT', { sessionId: '3', source: 'MANUAL' }, b);
    expect(
      punchInput('CHECK_OUT', { source: 'MANUAL', sessionId: 3 }, b).hash,
    ).toEqual(a.hash);
    expect(
      punchInput('CHECK_OUT', { sessionId: 3, source: 'CAMERA' }, b).hash,
    ).not.toEqual(a.hash);
    expect(
      punchInput(
        'CHECK_OUT',
        { sessionId: 3, source: 'MANUAL' },
        Buffer.from('other'),
      ).hash,
    ).not.toEqual(a.hash);
    expect(() =>
      punchInput('CHECK_IN', { source: 'MANUAL', digest: 'forged' }, b),
    ).toThrow();
    expect(fingerprint('REVIEW', [1, 'APPROVED', 'a'])).toHaveLength(32);
    expect(requestKey('a'.repeat(128))).toHaveLength(128);
    for (const invalid of ['', 'a'.repeat(129), 'a b'])
      expect(() => requestKey(invalid)).toThrow();
  });
  it('requires an active HR actor and eligible manual evidence', () => {
    expect(() =>
      requireHr({ role: 'EMPLOYEE', isActive: true } as Actor),
    ).toThrow();
    expect(() =>
      requireHr({ role: 'HR_ADMIN', isActive: false } as unknown as Actor),
    ).toThrow();
    const row = {
      source: 'MANUAL',
      storage_state: 'STORED',
      validation_state: 'PASSED',
      unexpired: 1,
    };
    reviewEligible(row);
    for (const change of [
      { source: 'CAMERA' },
      { storage_state: 'PURGED' },
      { validation_state: 'FAILED' },
      { unexpired: 0 },
    ])
      expect(() => reviewEligible({ ...row, ...change })).toThrow();
  });
  it('ships a closed evidence provider', async () => {
    await expect(new UnavailableEvidence().prepare()).rejects.toThrow(
      /unavailable/,
    );
  });
});
