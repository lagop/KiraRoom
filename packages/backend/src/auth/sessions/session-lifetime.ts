import {
  DEFAULT_APP_REFRESH_TOKEN_SECONDS,
  DEFAULT_REFRESH_TOKEN_SECONDS,
  parseJwtDuration,
} from "../../common/jwt-duration";

type Env = Record<string, string | undefined>;

/** A browser's session: JWT_REFRESH_EXPIRES_IN (7 days by default). */
export function browserRefreshSeconds(env: Env = process.env): number {
  return parseJwtDuration(env.JWT_REFRESH_EXPIRES_IN, DEFAULT_REFRESH_TOKEN_SECONDS);
}

/**
 * A sign-in from the installed app: JWT_APP_REFRESH_EXPIRES_IN (60 days by
 * default), and never shorter than a browser's.
 */
export function appRefreshSeconds(env: Env = process.env): number {
  return Math.max(
    parseJwtDuration(env.JWT_APP_REFRESH_EXPIRES_IN, DEFAULT_APP_REFRESH_TOKEN_SECONDS),
    browserRefreshSeconds(env),
  );
}

/**
 * How long a session's refresh token (and its cookie, and its row) lasts from
 * now. Each refresh starts the count again, so an installed app in use never
 * reaches the end; one left unused for the whole period signs in again.
 */
export function refreshSecondsFor(longLived: boolean, env: Env = process.env): number {
  return longLived ? appRefreshSeconds(env) : browserRefreshSeconds(env);
}
