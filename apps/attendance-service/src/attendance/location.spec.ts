import { LocationService, locationInput } from './location.js';
import { punchInput, fingerprint, sha256 } from './evidence.js';
const captured = {
  status: 'CAPTURED',
  latitude: -6.12345678,
  longitude: 106.12345678,
  accuracyMeters: 15.12345,
  capturedAt: '2026-12-06T01:02:03.123Z',
};
const header = (change = {}) => JSON.stringify({ ...captured, ...change });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('location metadata validation and immutable request identity', () => {
  it('normalizes finite coordinates, precision and key order', () => {
    expect(locationInput(header())).toEqual({
      ...captured,
      latitude: -6.123457,
      longitude: 106.123457,
      accuracyMeters: 15.123,
    });
    const a = punchInput(
      'CHECK_IN',
      { source: 'MANUAL' },
      Buffer.from('photo'),
      header(),
    );
    expect(
      punchInput(
        'CHECK_IN',
        { source: 'MANUAL' },
        Buffer.from('photo'),
        JSON.stringify(Object.fromEntries(Object.entries(captured).reverse())),
      ).hash,
    ).toEqual(a.hash);
    expect(
      punchInput(
        'CHECK_IN',
        { source: 'MANUAL' },
        Buffer.from('photo'),
        header({ latitude: 0 }),
      ).hash,
    ).not.toEqual(a.hash);
    const b = Buffer.from('legacy');
    expect(punchInput('CHECK_IN', { source: 'MANUAL' }, b).hash).toEqual(
      fingerprint('CHECK_IN', [null, 'MANUAL', sha256(b).toString('hex')]),
    );
    expect(locationInput(undefined).status).toBe('NOT_PROVIDED');
  });
  it.each([
    'null',
    '[]',
    '{}',
    '{',
    'x'.repeat(513),
    JSON.stringify({ status: 'CAPTURED' }),
    header({ latitude: 91 }),
    header({ longitude: -181 }),
    header({ latitude: '0' }),
    header({ accuracyMeters: -1 }),
    header({ capturedAt: '2026-02-30T01:02:03.123Z' }),
    header({ address: 'forged' }),
    header({ status: 'PERMISSION_DENIED' }),
    header({ status: 'OTHER' }),
  ])('rejects malformed or untrusted claims %s', (value) => {
    expect(() => locationInput(value)).toThrow();
  });
  it.each([
    'PERMISSION_DENIED',
    'POSITION_UNAVAILABLE',
    'TIMEOUT',
    'UNSUPPORTED',
    'NOT_PROVIDED',
  ])('accepts non-blocking %s without fabricated coordinates', (status) => {
    expect(locationInput(JSON.stringify({ status }))).toMatchObject({
      status,
      latitude: null,
      longitude: null,
      capturedAt: null,
    });
  });
});
describe('bounded server-side reverse geocoding', () => {
  const input = () => locationInput(header());
  const configure = () =>
    vi.stubEnv('ATTENDANCE_GEOCODER_URL', 'https://geo.example.test/reverse');
  it('does not transmit coordinates without configuration or capture', async () => {
    vi.stubEnv('ATTENDANCE_GEOCODER_URL', '');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect((await new LocationService().locate(input())).geocodeStatus).toBe(
      'UNAVAILABLE',
    );
    configure();
    expect(
      (await new LocationService().locate(locationInput(undefined)))
        .geocodeStatus,
    ).toBe('NOT_REQUESTED');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('saves a sanitized address and provider without sending employee IDs', async () => {
    configure();
    vi.stubEnv('ATTENDANCE_GEOCODER_NAME', '');
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json({ display_name: ' Synthetic\naddress ' }),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(await new LocationService().locate(input())).toMatchObject({
      address: 'Synthetic address',
      provider: 'geo.example.test',
      geocodeStatus: 'RESOLVED',
    });
    const [url, options] = fetcher.mock.calls[0];
    expect(url.searchParams.get('lat')).toBe('-6.123457');
    expect(
      [...url.searchParams.keys()].sort((a, b) => a.localeCompare(b)),
    ).toEqual(['addressdetails', 'format', 'lat', 'lon']);
    expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    () => Response.json({ display_name: '' }),
    () => Response.json({ display_name: 'x'.repeat(501) }),
    () => Response.json({ display_name: 3 }),
    () => Response.json({ error: 'unknown location' }),
    () => Response.json({ display_name: 'x'.repeat(17000) }),
    () =>
      new Response('broken', {
        headers: { 'content-type': 'application/json' },
      }),
    () => new Response('no', { status: 429 }),
    () => new Response('html'),
  ])(
    'records lookup failure without rejecting attendance input',
    async (factory) => {
      configure();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(factory()));
      expect(await new LocationService().locate(input())).toMatchObject({
        status: 'CAPTURED',
        geocodeStatus: 'UNAVAILABLE',
        address: null,
      });
    },
  );
  it('handles network/timeout failure', async () => {
    configure();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    expect((await new LocationService().locate(input())).geocodeStatus).toBe(
      'UNAVAILABLE',
    );
  });
  it.each([
    'http://external.test/reverse',
    'https://user:pass@example.test/reverse',
    'https://nominatim.openstreetmap.org/reverse',
    'https://example.test/reverse?key=secret',
    'https://example.test/#x',
  ])('rejects unsafe or public endpoints %s', async (url) => {
    vi.stubEnv('ATTENDANCE_GEOCODER_URL', url);
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect((await new LocationService().locate(input())).geocodeStatus).toBe(
      'UNAVAILABLE',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('bounds concurrent lookups with no unbounded queue', async () => {
    configure();
    const gate = Promise.withResolvers<Response>();
    const fetcher = vi
      .fn()
      .mockImplementation(() =>
        gate.promise.then(() =>
          Response.json({ display_name: 'Test address' }),
        ),
      );
    vi.stubGlobal('fetch', fetcher);
    const service = new LocationService();
    const running = Array.from({ length: 4 }, () => service.locate(input()));
    expect((await service.locate(input())).geocodeStatus).toBe('UNAVAILABLE');
    expect(fetcher).toHaveBeenCalledTimes(4);
    gate.resolve(Response.json({}));
    await Promise.all(running);
    expect((await service.locate(input())).geocodeStatus).toBe('RESOLVED');
  });
});

describe('IP fallback is city-only and separate from browser location', () => {
  const failed = () =>
    locationInput(JSON.stringify({ status: 'PERMISSION_DENIED' }));
  it('extracts only city/region/country, ignores a street and coordinates, and never retains the raw IP', async () => {
    vi.stubEnv('ATTENDANCE_IP_GEOCODER_URL', 'https://ip.example.test/lookup');
    vi.stubEnv('ATTENDANCE_IP_GEOCODER_NAME', '');
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        city: 'Jakarta',
        region: 'DKI Jakarta',
        country: 'Indonesia',
        street: 'Must not be saved',
        display_name: 'Must not be saved',
        latitude: 12,
        longitude: 34,
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    const result = await new LocationService().locate(failed(), '203.0.113.7');
    expect(result).toMatchObject({
      status: 'PERMISSION_DENIED',
      source: 'IP',
      address: 'Jakarta, DKI Jakarta, Indonesia',
      latitude: null,
      longitude: null,
      capturedAt: null,
      geocodeStatus: 'RESOLVED',
    });
    expect(JSON.stringify(result)).not.toContain('203.0.113.7');
    expect(JSON.stringify(result)).not.toContain('Must not be saved');
    expect(fetcher.mock.calls[0][0].searchParams.get('ip')).toBe('203.0.113.7');
  });
  it('requires an actual city and never treats an IP street label as a city', async () => {
    vi.stubEnv('ATTENDANCE_IP_GEOCODER_URL', 'https://ip.example.test/lookup');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ display_name: 'Street only', country: 'Indonesia' }),
        ),
    );
    expect(
      await new LocationService().locate(failed(), '203.0.113.7'),
    ).toMatchObject({
      source: 'IP',
      address: null,
      geocodeStatus: 'UNAVAILABLE',
    });
  });
  it('does not perform IP lookup for captured coordinates, legacy clients, or invalid IPs', async () => {
    vi.stubEnv('ATTENDANCE_GEOCODER_URL', '');
    vi.stubEnv('ATTENDANCE_IP_GEOCODER_URL', 'https://ip.example.test/lookup');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const service = new LocationService();
    expect(
      (await service.locate(locationInput(header()), '203.0.113.7')).source,
    ).toBe('BROWSER');
    expect(
      (await service.locate(locationInput(undefined), '203.0.113.7')).source,
    ).toBe('NONE');
    expect((await service.locate(failed(), 'malformed')).source).toBe('NONE');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
