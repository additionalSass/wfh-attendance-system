import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const REQUEST_TIMEOUT_MS = 5_000;

const LOOPBACK_HOSTS = new Set([
  '127.0.0.1',
  'localhost',
  '[::1]',
]);

export class ResetMailError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly status?: number,
    public readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'ResetMailError';
  }
}

@Injectable()
export class ResetMailer {
  constructor(
    @Inject(ConfigService)
    private readonly config: ConfigService,
  ) {}

  private settings() {
    const key = this.config
      .get<string>('RESEND_API_KEY')
      ?.trim();

    const from = this.config
      .get<string>('RESET_EMAIL_FROM')
      ?.trim();

    const rawOrigin = this.config
      .get<string>('PUBLIC_APP_ORIGIN')
      ?.trim();

    const environment =
      this.config.get<string>('NODE_ENV');

    const localEnvironment =
      environment === 'development' ||
      environment === 'test';

    const origin = rawOrigin
      ? URL.parse(rawOrigin)
      : null;

    const secure =
      origin?.protocol === 'https:' ||
      (localEnvironment &&
        origin?.protocol === 'http:' &&
        LOOPBACK_HOSTS.has(origin.hostname));

    if (
      !key ||
      /\s/.test(key) ||
      !from ||
      /[\r\n]/.test(from) ||
      !origin ||
      origin.href !== `${origin.origin}/` ||
      !secure ||
      (!localEnvironment &&
        LOOPBACK_HOSTS.has(origin.hostname))
    ) {
      throw new ServiceUnavailableException(
        'Password email delivery is unavailable',
      );
    }

    return { key, from, origin };
  }

  assertConfigured(): void {
    this.settings();
  }

  async send(
    email: string,
    token: string,
    requestId: string,
  ): Promise<string> {
    const { key, from, origin } = this.settings();

    if (
      !email.trim() ||
      !token ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)
    ) {
      throw new ResetMailError(
        'Invalid password email parameters',
        false,
      );
    }

    const link = new URL('/reset-password', origin);

    link.hash = new URLSearchParams({
      token,
    }).toString();

    const body = JSON.stringify({
      from,
      to: [email],
      subject: 'Set your WFH Attendance password',
      text: [
        'A password setup or reset was requested for your account.',
        '',
        'Use the following link before it expires:',
        '',
        link.href,
        '',
        'If you did not request this email, you can ignore it.',
      ].join('\n'),
    });

    let response: Response;

    try {
      response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Idempotency-Key': `password-reset/${requestId}`,
        },
        body,
      });
    } catch {
      throw new ResetMailError(
        'Password email request failed; outcome unknown',
        true,
      );
    }

    const data: unknown = await response
      .json()
      .catch(() => null);

    const result =
      data !== null && typeof data === 'object'
        ? (data as Record<string, unknown>)
        : {};

    if (!response.ok) {
      const quotaExceeded =
        result.name === 'daily_quota_exceeded' ||
        result.name === 'monthly_quota_exceeded';

      const retryable =
        response.status >= 500 ||
        (response.status === 429 && !quotaExceeded) ||
        (response.status === 409 &&
          result.name === 'concurrent_idempotent_requests');

      throw new ResetMailError(
        `Password email provider returned HTTP ${response.status}`,
        retryable,
        response.status,
        response.headers.get('retry-after') ?? undefined,
      );
    }

    if (typeof result.id !== 'string' || !result.id.trim()) {
      throw new ResetMailError(
        'Password email provider returned an invalid response',
        true,
        response.status,
      );
    }

    return result.id;
  }
}

