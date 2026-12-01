"use client";

import { useRouter } from "next/navigation";
import { Suspense, use, useEffect, useState } from "react";
import { Household } from "@/components/Household";
import { api } from "@/lib/client";

// A shared link like /j/KMQT: find the open bill with that code and go to it.
// Route params are read inside <Suspense> so the page shell can still be prerendered (cacheComponents).
export default function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <Suspense fallback={null}>
      <Household>
        <Join params={params} />
      </Household>
    </Suspense>
  );
}

function Join({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ id: string }>(`/api/join/${encodeURIComponent(code)}`)
      .then(({ id }) => router.replace(`/b/${id}`))
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't find that bill."));
  }, [code, router]);
  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center gap-4 px-4 text-center">
      {error ? (
        <>
          <p className="text-lg font-medium">{error}</p>
          <button type="button" onClick={() => router.replace("/")} className="h-12 rounded-xl bg-accent px-6 font-semibold text-white">
            Go home
          </button>
        </>
      ) : (
        <p className="text-muted">Opening bill {code.toUpperCase()}…</p>
      )}
    </div>
  );
}
