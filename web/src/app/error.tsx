"use client";

import { useEffect } from "react";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted">The page hit an unexpected error. Your bill is safe; try again.</p>
      <button type="button" onClick={() => retry()} className="rounded-lg bg-accent px-5 py-3 font-medium text-white">
        Try again
      </button>
    </main>
  );
}
