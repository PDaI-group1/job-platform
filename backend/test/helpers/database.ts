// Tests that write data need a separate test database: TEST_DATABASE_URL
// locally (its name must contain "test"), the throwaway database in CI.
export const test_database_url =
  process.env.TEST_DATABASE_URL ?? (process.env.CI ? process.env.DATABASE_URL : undefined);

// Returns the URL, or throws if it does not look like a test database.
export function use_test_database(): string {
  const url = test_database_url!;
  const name = new URL(url).pathname.slice(1);
  if (!process.env.CI && !/test/i.test(name)) {
    throw new Error(`Refusing to run write tests on "${name}": use a separate test database.`);
  }
  return url;
}
