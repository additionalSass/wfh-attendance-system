import { isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import { choice, fields, invalid } from './input.js';

export const locationStatuses = [
  'CAPTURED',
  'PERMISSION_DENIED',
  'POSITION_UNAVAILABLE',
  'TIMEOUT',
  'UNSUPPORTED',
  'NOT_PROVIDED',
] as const;
export type LocationInput = {
  status: (typeof locationStatuses)[number];
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  capturedAt: string | null;
};
export type Located = LocationInput & {
  source: 'BROWSER' | 'IP' | 'NONE';
  address: string | null;
  geocodeStatus: 'NOT_REQUESTED' | 'RESOLVED' | 'UNAVAILABLE';
  provider: string | null;
};

// JSON metadata travels separately from the raw photo, never in query/access-log URLs.
export function locationInput(header: unknown): LocationInput {
  let value: unknown = { status: 'NOT_PROVIDED' };
  if (header !== undefined) {
    if (typeof header !== 'string' || Buffer.byteLength(header) > 512)
      invalid('location');
    try {
      value = JSON.parse(header);
    } catch {
      invalid('location JSON');
    }
  }
  const b = fields(value, [
    'status',
    'latitude',
    'longitude',
    'accuracyMeters',
    'capturedAt',
  ]);
  const status = choice(b.status, 'location status', locationStatuses);
  if (status !== 'CAPTURED') {
    if (Object.keys(b).some((k) => k !== 'status'))
      invalid('unavailable location coordinates');
    return {
      status,
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      capturedAt: null,
    };
  }
  const numeric = (v: unknown, min: number, max: number, precision: number) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
      invalid('location coordinates');
    return Number(v.toFixed(precision));
  };
  if (
    typeof b.capturedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(b.capturedAt) ||
    !Number.isFinite(Date.parse(b.capturedAt)) ||
    new Date(b.capturedAt).toISOString() !== b.capturedAt ||
    Number(b.capturedAt.slice(0, 4)) < 1000
  )
    invalid('location capture time');
  return {
    status,
    latitude: numeric(b.latitude, -90, 90, 6),
    longitude: numeric(b.longitude, -180, 180, 6),
    accuracyMeters: numeric(b.accuracyMeters, 0, 999999999.999, 3),
    capturedAt: b.capturedAt,
  };
}

@Injectable()
export class LocationService {
  private active = 0;
  async locate(input: LocationInput, clientIp?: string): Promise<Located> {
    const ip = clientIp && isIP(clientIp) ? clientIp : undefined;
    // Old clients did not request location. Do not silently enrich their historical semantics.
    const useIp =
      input.status !== 'CAPTURED' && input.status !== 'NOT_PROVIDED' && !!ip;
    const endpoint = useIp
      ? process.env.ATTENDANCE_IP_GEOCODER_URL
      : process.env.ATTENDANCE_GEOCODER_URL;
    const result: Located = {
      ...input,
      source: input.status === 'CAPTURED' ? 'BROWSER' : useIp ? 'IP' : 'NONE',
      address: null,
      geocodeStatus:
        input.status === 'CAPTURED' || useIp ? 'UNAVAILABLE' : 'NOT_REQUESTED',
      provider: null,
    };
    if (
      (input.status !== 'CAPTURED' && !useIp) ||
      !endpoint ||
      this.active >= 4
    )
      return result;
    this.active++;
    try {
      const url = new URL(endpoint);
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
      if (
        (url.protocol !== 'https:' &&
          !(
            url.protocol === 'http:' &&
            local &&
            process.env.NODE_ENV !== 'production'
          )) ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        url.hostname === 'nominatim.openstreetmap.org'
      )
        return result;
      if (useIp) {
        url.searchParams.set('ip', ip!);
      } else {
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('lat', String(input.latitude));
        url.searchParams.set('lon', String(input.longitude));
        url.searchParams.set('addressdetails', '0');
      }
      const provider =
        (useIp
          ? process.env.ATTENDANCE_IP_GEOCODER_NAME
          : process.env.ATTENDANCE_GEOCODER_NAME
        )?.trim() || url.hostname;
      if (
        !provider.trim() ||
        provider.length > 128 ||
        // oxlint-disable-next-line no-control-regex -- Reject control characters in provider metadata.
        /[\u0000-\u001f\u007f]/u.test(provider)
      )
        return result;
      result.provider = provider;
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1500),
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'WFH-Attendance/0.1',
        },
      });
      if (
        !response.ok ||
        !response.headers
          .get('content-type')
          ?.toLowerCase()
          .startsWith('application/json')
      ) {
        await response.body?.cancel();
        return result;
      }
      const reader = response.body?.getReader();
      if (!reader) return result;
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > 16384) {
            await reader.cancel();
            return result;
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object') return result;
      const record = body as Record<string, unknown>;
      const clean = (value: unknown, max: number) => {
        if (typeof value !== 'string') return null;
        // oxlint-disable-next-line no-control-regex -- Strip untrusted provider control characters.
        const text = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim();
        return text && Array.from(text).length <= max ? text : null;
      };
      // IP providers must supply structured city fields. Ignore street/address/coordinates entirely.
      const city = useIp ? clean(record.city, 150) : null;
      const address = useIp
        ? city &&
          [city, clean(record.region, 150), clean(record.country, 150)]
            .filter(Boolean)
            .join(', ')
        : clean(record.display_name, 500);
      if (!address) return result;
      return { ...result, address, geocodeStatus: 'RESOLVED' };
    } catch {
      return result;
    } finally {
      this.active--;
    }
  }
}

export function locationColumns(alias: string) {
  return `JSON_OBJECT('source',${alias}.location_source,'status',${alias}.location_status,'latitude',${alias}.latitude,'longitude',${alias}.longitude,
    'accuracyMeters',${alias}.accuracy_meters,'capturedAt',DATE_FORMAT(${alias}.location_captured_at,'%Y-%m-%dT%H:%i:%s.%fZ'),
    'address',${alias}.location_address,'geocodeStatus',${alias}.geocode_status,'provider',${alias}.geocode_provider)`;
}
