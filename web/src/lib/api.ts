import "server-only";
import { Conflict, Forbidden, NotFound } from "./bills";

// Shared helpers for the API route handlers.

export function fail(status: number, error: string) {
  return Response.json({ error }, { status });
}

/** Run a handler and turn known errors into clean JSON responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof NotFound) return fail(404, error.message);
    if (error instanceof Conflict) return fail(409, error.message);
    if (error instanceof Forbidden) return fail(403, error.message);
    if (error instanceof BadRequest) return fail(400, error.message);
    console.error(error);
    return fail(500, "Something went wrong on the server.");
  }
}

export class BadRequest extends Error {}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequest("Expected a JSON body.");
  return body as Record<string, unknown>;
}

export function intField(body: Record<string, unknown>, key: string): number {
  const v = body[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2_147_483_647) throw new BadRequest(`Missing or bad ${key}.`);
  return v;
}

export function strField(body: Record<string, unknown>, key: string, max = 64): string {
  const v = body[key];
  if (typeof v !== "string" || v.trim() === "" || v.length > max) throw new BadRequest(`Missing or bad ${key}.`);
  return v.trim();
}

/** A Venmo username without the @, or null. */
export function venmoField(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw new BadRequest("Bad Venmo username.");
  const name = v.trim().replace(/^@/, "");
  if (name === "") return null;
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(name)) throw new BadRequest("A Venmo username has only letters, numbers, - and _.");
  return name;
}
