"use client";

import type { Bill, BillSummary, Roommate } from "./bills";

// Browser-side helpers for talking to the API.

export type { Bill, BillSummary, Roommate };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Fetch JSON from our API. Throws ApiError with the server's message; status 401 means "ask for the passcode". */
export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      ...(json !== undefined ? { body: JSON.stringify(json), headers: { "content-type": "application/json", ...rest.headers } } : {}),
    });
  } catch {
    throw new ApiError("Couldn't reach the server. Check your connection.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? "Something went wrong.", res.status);
  return data as T;
}

const ME_KEY = "me";

export function loadMe(): number | null {
  try {
    const n = Number(localStorage.getItem(ME_KEY));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveMe(id: number | null) {
  try {
    if (id === null) localStorage.removeItem(ME_KEY);
    else localStorage.setItem(ME_KEY, String(id));
  } catch {
    // Private browsing: they'll be asked again next time.
  }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

export function joinLink(code: string): string {
  return `${window.location.origin}/j/${code}`;
}
