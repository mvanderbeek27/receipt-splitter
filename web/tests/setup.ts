// Point the data layer at the throwaway test database, never the real one.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:receipt@127.0.0.1:5434/receipt_test";
delete process.env.RECEIPT_DEMO;
