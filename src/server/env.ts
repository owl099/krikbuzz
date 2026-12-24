const EXAMPLE_JWT_SECRET = 'change-me-in-production';

/** Fails fast at startup if JWT_SECRET is missing or was left as the
 * placeholder from .env.example — either one means every token this
 * process issues (or accepts) is forgeable. */
export function requireJwtSecret(value: string | undefined): string {
  if (!value) {
    throw new Error('JWT_SECRET is required');
  }
  if (value === EXAMPLE_JWT_SECRET) {
    throw new Error('JWT_SECRET must not be left as the .env.example placeholder value');
  }
  return value;
}
