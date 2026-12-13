// Where the tests run and who they sign in as. Passwords come from the environment only (GitHub Actions secrets in CI).
// SITE_URL points the read-only outside checks (tests/outside) at production; everything else runs on staging only.
export const BASE_URL = (process.env.SITE_URL || process.env.STAGING_URL || 'https://staging.squareump.com.au').replace(/\/$/, '') + '/';
export const PRODUCTION_HOST = 'www.squareump.com.au';
export const IS_PRODUCTION = new URL(BASE_URL).host === PRODUCTION_HOST;

export type Who = 'officer' | 'umpire' | 'applicant';

export const ACCOUNTS: Record<Who, { email: string; password: string }> = {
  officer: { email: process.env.TEST_OFFICER_EMAIL || 'test-officer@thirdumpire.test', password: process.env.TEST_OFFICER_PASSWORD || '' },
  umpire: { email: process.env.TEST_UMPIRE_EMAIL || 'test-umpire@thirdumpire.test', password: process.env.TEST_UMPIRE_PASSWORD || '' },
  applicant: { email: process.env.TEST_APPLICANT_EMAIL || 'test-applicant@thirdumpire.test', password: process.env.TEST_APPLICANT_PASSWORD || '' },
};

export const authFile = (who: Who) => `.auth/${who}.json`;
