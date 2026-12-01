"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, initials, loadMe, saveMe, type Roommate } from "@/lib/client";

// Wraps every screen: makes sure this phone has the household passcode and knows who is holding it.

interface HouseholdValue {
  me: Roommate;
  roommates: Roommate[];
  byId: Map<number, Roommate>;
  reload: () => Promise<void>;
  switchPerson: () => void;
}

const HouseholdContext = createContext<HouseholdValue | null>(null);

export function useHousehold(): HouseholdValue {
  const value = useContext(HouseholdContext);
  if (!value) throw new Error("useHousehold must be used inside <Household>");
  return value;
}

type State =
  | { kind: "loading" }
  | { kind: "passcode" }
  | { kind: "error"; message: string }
  | { kind: "ready"; roommates: Roommate[]; meId: number | null };

export function Household({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const reload = useCallback(async () => {
    try {
      const { roommates } = await api<{ roommates: Roommate[] }>("/api/roommates");
      const saved = loadMe();
      setState({ kind: "ready", roommates, meId: roommates.some((r) => r.id === saved) ? saved : null });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setState({ kind: "passcode" });
      else setState({ kind: "error", message: error instanceof Error ? error.message : "Something went wrong." });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load of the roommate list
    void reload();
  }, [reload]);

  if (state.kind === "loading") return <Centered><p className="text-muted">Loading…</p></Centered>;
  if (state.kind === "passcode") return <PasscodeForm onUnlocked={reload} />;
  if (state.kind === "error")
    return (
      <Centered>
        <p className="text-lg font-medium">{state.message}</p>
        <button type="button" onClick={() => void reload()} className="h-12 rounded-xl bg-accent px-6 font-semibold text-white">
          Try again
        </button>
      </Centered>
    );

  const me = state.roommates.find((r) => r.id === state.meId);
  if (!me)
    return (
      <WhoAreYou
        roommates={state.roommates}
        onPick={(id) => {
          saveMe(id);
          setState({ ...state, meId: id });
        }}
        onAdded={async (id) => {
          saveMe(id);
          await reload();
        }}
      />
    );

  const value: HouseholdValue = {
    me,
    roommates: state.roommates,
    byId: new Map(state.roommates.map((r) => [r.id, r])),
    reload,
    switchPerson: () => {
      saveMe(null);
      setState({ ...state, meId: null });
    },
  };
  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>;
}

export function Avatar({ person, size = "md", ring = false }: { person: Roommate | undefined; size?: "sm" | "md" | "lg"; ring?: boolean }) {
  const cls = size === "sm" ? "h-6 w-6 text-[10px]" : size === "lg" ? "h-12 w-12 text-base" : "h-8 w-8 text-xs";
  return (
    <span
      title={person?.name}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${cls} ${ring ? "ring-2 ring-background" : ""}`}
      style={{ background: person?.color ?? "#888" }}
    >
      {initials(person?.name ?? "?")}
    </span>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[80vh] flex-col items-center justify-center gap-4 px-4 text-center">{children}</div>;
}

function PasscodeForm({ onUnlocked }: { onUnlocked: () => Promise<void> }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mx-auto flex min-h-[80vh] w-full max-w-xs flex-col items-center justify-center gap-4 px-4 text-center"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/api/unlock", { method: "POST", json: { passcode: value } });
          await onUnlocked();
        } catch (err) {
          setError(err instanceof Error ? err.message : "That didn't work.");
          setBusy(false);
        }
      }}
    >
      <h1 className="text-2xl font-bold">Household passcode</h1>
      <p className="text-muted">Ask whoever set this up. You only enter it once on this phone.</p>
      <input
        aria-label="Passcode"
        type="password"
        autoFocus
        className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-center text-lg"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      <button type="submit" disabled={busy || value === ""} className="h-12 w-full rounded-xl bg-accent font-semibold text-white disabled:opacity-60">
        {busy ? "Checking…" : "Unlock"}
      </button>
    </form>
  );
}

function WhoAreYou({ roommates, onPick, onAdded }: { roommates: Roommate[]; onPick: (id: number) => void; onAdded: (id: number) => Promise<void> }) {
  const [adding, setAdding] = useState(roommates.length === 0);
  const [name, setName] = useState("");
  const [venmo, setVenmo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="mx-auto flex min-h-[80vh] w-full max-w-sm flex-col justify-center gap-6 px-4">
      <div className="text-center">
        <h1 className="text-2xl font-bold">Who’s using this phone?</h1>
        <p className="mt-1 text-muted">Pick yourself once. You can switch later.</p>
      </div>

      {roommates.length > 0 && (
        <ul className="grid grid-cols-2 gap-3">
          {roommates.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onPick(r.id)}
                className="flex h-24 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-line bg-surface active:scale-[0.98]"
              >
                <Avatar person={r} size="lg" />
                <span className="font-medium">{r.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form
          className="space-y-3 rounded-2xl border border-line bg-surface p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const { roommate } = await api<{ roommate: Roommate }>("/api/roommates", { method: "POST", json: { name, venmo } });
              await onAdded(roommate.id);
            } catch (err) {
              setError(err instanceof Error ? err.message : "That didn't work.");
              setBusy(false);
            }
          }}
        >
          <p className="font-semibold">Add yourself</p>
          <input
            aria-label="Your name"
            placeholder="First name"
            autoFocus
            maxLength={30}
            className="h-12 w-full rounded-xl border border-line bg-background px-4"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            aria-label="Venmo username"
            placeholder="Venmo username (optional)"
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={31}
            className="h-12 w-full rounded-xl border border-line bg-background px-4"
            value={venmo}
            onChange={(e) => setVenmo(e.target.value)}
          />
          <p className="text-xs text-muted">So roommates can pay you back with one tap.</p>
          {error && <p className="text-sm text-bad">{error}</p>}
          <button type="submit" disabled={busy || name.trim() === ""} className="h-12 w-full rounded-xl bg-accent font-semibold text-white disabled:opacity-60">
            {busy ? "Adding…" : "Add me"}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="h-11 text-sm text-accent">
          I’m not on the list
        </button>
      )}
    </div>
  );
}
