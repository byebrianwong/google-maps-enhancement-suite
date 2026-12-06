"use client";

import { ArrowLeft, Check, ChevronDown, FileUp, Search, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  bestCandidate,
  findDuplicates,
  importNote,
  lookupQuery,
  type ExtractedPlace,
  type LatLng,
  type LookupCandidate,
  type SavedPlaceForImport,
} from "@repo/core";
import { importPlaces, type ImportInput } from "@/lib/actions";
import { useLocalState } from "@/lib/hooks";
import { MapViewLazy } from "./MapViewLazy";

// The import page: paste or upload text, see the places found in it with
// their best match, fix what is wrong, then save the accepted ones to a
// type in one go. See lib/importing/ for the server side.

type TypeOption = { id: string; name: string; emoji: string; color: string };

type Row = {
  key: string;
  extracted: ExtractedPlace;
  name: string; // what will be saved; starts as the name in the text
  lookup: "loading" | "done" | "error";
  error: string | null;
  candidates: LookupCandidate[];
  chosen: string | null; // key of the chosen candidate
  confident: boolean; // the chosen match's name looks like the text's name
  include: boolean;
  mergeInto: string | null; // saved place to add the type to, instead of a new place
};

// How many lookups run at once. Photon and Google both cope with more, but
// a few at a time keeps the order on screen and avoids rate limits.
const CONCURRENCY = 3;

const NEW_TYPE_COLORS = ["#3182ce", "#d53f8c", "#dd6b20", "#805ad5", "#319795", "#b7791f"];

export function ImportPlaces({
  types,
  saved,
  home,
  extractor,
  provider,
  maxChars,
}: {
  types: TypeOption[];
  saved: SavedPlaceForImport[];
  home: LatLng | null;
  extractor: "claude" | "lines";
  provider: "google" | "photon";
  maxChars: number;
}) {
  const router = useRouter();
  const [, setPlacesFilter] = useLocalState<string>("places.filter", "all");
  const [stage, setStage] = useState<"input" | "review">("input");
  const [text, setText] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [method, setMethod] = useState<"claude" | "lines" | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<string>("new"); // a type id, or "new"
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("📍");
  const [saving, startSaving] = useTransition();
  const runId = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  function patchRow(key: string, patch: Partial<Row> | ((r: Row) => Partial<Row>)) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...(typeof patch === "function" ? patch(r) : patch) } : r)));
  }

  // Sets a row's match and works out whether that place is already saved.
  // A place already saved gets the type added, unless the person says
  // "save as a new place".
  function withMatch(candidates: LookupCandidate[], candidateKey: string | null, confident: boolean): Partial<Row> {
    const c = candidates.find((x) => x.key === candidateKey) ?? null;
    const dup = c ? findDuplicates(c, saved)[0] ?? null : null;
    return { chosen: c?.key ?? null, confident: !!c && confident, mergeInto: dup?.id ?? null, include: !!c };
  }

  async function lookup(key: string, query: string, nearHome: boolean, run: number) {
    patchRow(key, { lookup: "loading", error: null });
    const params = new URLSearchParams({ q: query });
    // With no area in the text, prefer results near home.
    if (nearHome && home) {
      params.set("lat", String(home.lat));
      params.set("lng", String(home.lng));
    }
    try {
      const res = await fetch(`/api/import/lookup?${params}`);
      const json = (await res.json()) as { candidates: LookupCandidate[]; error?: string };
      if (run !== runId.current) return;
      if (json.error) throw new Error(json.error);
      patchRow(key, (r) => {
        const best = bestCandidate(r.name, json.candidates);
        const chosenKey = best ? json.candidates[best.index].key : null;
        return { candidates: json.candidates, lookup: "done", ...withMatch(json.candidates, chosenKey, best?.confident ?? false) };
      });
    } catch (err) {
      if (run !== runId.current) return;
      patchRow(key, { lookup: "error", error: (err as Error).message, include: false });
    }
  }

  async function lookupAll(list: Row[], run: number) {
    let next = 0;
    const worker = async () => {
      while (next < list.length && run === runId.current) {
        const r = list[next++];
        await lookup(r.key, lookupQuery(r.extracted), !r.extracted.area, run);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  async function findPlaces() {
    setError(null);
    if (!text.trim()) return setError("Paste some text or choose a file first.");
    if (text.length > maxChars) return setError(`That is ${text.length.toLocaleString()} characters. The limit is ${maxChars.toLocaleString()}.`);
    setExtracting(true);
    try {
      const res = await fetch("/api/import/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const json = (await res.json()) as { places?: ExtractedPlace[]; method?: "claude" | "lines"; error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
      const found = json.places ?? [];
      if (found.length === 0) throw new Error("No places found in that text.");
      const run = ++runId.current;
      const list: Row[] = found.map((p, i) => ({
        key: `${run}-${i}`,
        extracted: p,
        name: p.name,
        lookup: "loading",
        error: null,
        candidates: [],
        chosen: null,
        confident: false,
        include: true,
        mergeInto: null,
      }));
      setMethod(json.method ?? null);
      setRows(list);
      setSelected(null);
      setStage("review");
      void lookupAll(list, run);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExtracting(false);
    }
  }

  async function readFile(file: File) {
    if (file.size > maxChars * 4) return setError("That file is too big. Choose a text file under 500 KB.");
    setText(await file.text());
    setError(null);
  }

  // Rows that will be saved, and which candidate each one uses.
  const accepted = rows.filter((r) => r.include && r.chosen);
  const loadingCount = rows.filter((r) => r.lookup === "loading").length;
  const savedById = useMemo(() => new Map(saved.map((p) => [p.id, p])), [saved]);

  // The same place chosen by two rows: the later row is flagged.
  const repeatOf = useMemo(() => {
    const firstByCandidate = new Map<string, number>();
    const out = new Map<string, number>();
    rows.forEach((r, i) => {
      if (!r.include || !r.chosen) return;
      const c = r.candidates.find((x) => x.key === r.chosen);
      const id = c?.googlePlaceId ?? c?.osmId ?? r.chosen;
      const first = firstByCandidate.get(id);
      if (first == null) firstByCandidate.set(id, i);
      else out.set(r.key, first + 1);
    });
    return out;
  }, [rows]);

  const markers = rows.flatMap((r, i) => {
    const c = r.chosen ? r.candidates.find((x) => x.key === r.chosen) : null;
    if (!c) return [];
    return [
      {
        id: r.key,
        lat: c.lat,
        lng: c.lng,
        label: `${i + 1}. ${r.name}`,
        color: !r.include ? "#9ca3af" : r.confident ? "#2f855a" : "#d69e2e",
        dim: !r.include,
        selected: selected === r.key,
      },
    ];
  });

  // Refit the map as lookups finish, then leave it alone.
  const fitKey = `${stage}:${rows.length}:${loadingCount === 0 ? "done" : Math.floor((rows.length - loadingCount) / 5)}`;

  function save() {
    setError(null);
    if (accepted.length === 0) return setError("No places are ticked.");
    const type: ImportInput["type"] =
      target === "new"
        ? { kind: "new", name: newName.trim(), emoji: newEmoji.trim() || "📍", color: NEW_TYPE_COLORS[types.length % NEW_TYPE_COLORS.length] }
        : { kind: "existing", typeId: target };
    if (type.kind === "new" && !type.name) return setError("Name the new list, for example “Tokyo food”.");
    const payload: ImportInput["rows"] = accepted.flatMap((r): ImportInput["rows"] => {
      if (repeatOf.has(r.key)) return [];
      const notes = importNote(r.extracted);
      if (r.mergeInto) return [{ kind: "existing" as const, placeId: r.mergeInto, notes }];
      const c = r.candidates.find((x) => x.key === r.chosen)!;
      return [
        {
          kind: "new" as const,
          name: r.name.trim() || c.name,
          lat: c.lat,
          lng: c.lng,
          address: c.address,
          source: c.source,
          googlePlaceId: c.googlePlaceId,
          osmId: c.osmId,
          notes,
        },
      ];
    });
    startSaving(async () => {
      try {
        const result = await importPlaces({ type, rows: payload });
        setPlacesFilter(result.typeId);
        router.push("/places");
      } catch (err) {
        setError((err as Error).message);
      }
    });
  }

  // Scroll the chosen row into view when its marker is clicked.
  useEffect(() => {
    if (selected) document.getElementById(`row-${selected}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  if (stage === "input") {
    return (
      <div className="flex-1 flex justify-center">
        <div className="w-full max-w-2xl p-4 space-y-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Import places</h1>
            <p className="text-sm text-ink-2 mt-1">
              Paste a list of places, such as an Instagram caption or a note, or choose a text file. You can check every match before
              anything is saved.
            </p>
          </div>
          <textarea
            className="input min-h-[45vh] font-mono text-sm"
            placeholder={"Best coffee in Tokyo ☕️\n1. Fuglen Tokyo - Shibuya\n2. Onibus Coffee (Nakameguro)\n…"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" onClick={findPlaces} disabled={extracting || !text.trim()}>
              <Search size={15} />
              {extracting ? (extractor === "claude" ? "Claude is reading…" : "Reading…") : "Find places"}
            </button>
            <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={extracting}>
              <FileUp size={15} /> Choose a file
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,.md,.csv,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void readFile(f);
                e.target.value = "";
              }}
            />
            <span className="text-xs text-ink-3 ml-auto tabular-nums">{text.length.toLocaleString()} characters</span>
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="text-xs text-ink-3 space-y-1">
            <p>
              {extractor === "claude"
                ? "Claude reads the text and picks out the places, so captions and messy lists work."
                : "No Anthropic API key is set, so each line is read as one place. Set ANTHROPIC_API_KEY to have Claude read messy text."}
            </p>
            <p>
              {provider === "google"
                ? "Matches come from Google Maps, with Google's place id saved for the Chrome extension."
                : "Matches come from OpenStreetMap. Set GOOGLE_MAPS_API_KEY (with Places API) for Google Maps matches."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 md:flex-none flex flex-col md:flex-row md:h-[calc(100dvh-3.5rem)]">
      <section className="md:w-[480px] md:shrink-0 md:border-r border-line order-2 md:order-1 flex flex-col md:min-h-0">
        <div className="p-4 space-y-3 md:overflow-y-auto md:flex-1">
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-sm" onClick={() => setStage("input")} title="Back to the text">
              <ArrowLeft size={15} />
            </button>
            <h1 className="text-2xl font-bold tracking-tight">Check {rows.length} {rows.length === 1 ? "place" : "places"}</h1>
          </div>
          <p className="text-xs text-ink-3">
            {method === "lines" ? "Read one place per line. " : "Found by Claude. "}
            {loadingCount > 0
              ? `Looking up ${loadingCount} more…`
              : `${accepted.length} ticked. Yellow pins are unsure matches; check those first.`}
          </p>

          <ol className="space-y-2">
            {rows.map((r, i) => (
              <ReviewRow
                key={r.key}
                index={i}
                row={r}
                selected={selected === r.key}
                repeatOf={repeatOf.get(r.key) ?? null}
                mergeTarget={r.mergeInto ? savedById.get(r.mergeInto) ?? null : null}
                duplicateOf={(() => {
                  const c = r.candidates.find((x) => x.key === r.chosen);
                  return c ? findDuplicates(c, saved)[0] ?? null : null;
                })()}
                onSelect={() => setSelected(r.key)}
                onChange={(p) => patchRow(r.key, p)}
                onChoose={(k) => patchRow(r.key, (cur) => withMatch(cur.candidates, k, true))}
                onSearch={(q) => lookup(r.key, q, !r.extracted.area, runId.current)}
              />
            ))}
          </ol>
        </div>

        <div className="sticky bottom-16 md:bottom-0 border-t border-line bg-surface p-4 space-y-3">
          <div>
            <div className="label">Save to</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="chip" data-active={target === "new"} onClick={() => setTarget("new")}>
                ＋ New list
              </button>
              {types.map((t) => (
                <button key={t.id} type="button" className="chip" data-active={target === t.id} onClick={() => setTarget(t.id)}>
                  {t.emoji} {t.name}
                </button>
              ))}
            </div>
          </div>
          {target === "new" && (
            <div className="flex gap-2">
              <input
                className="input !w-16 text-center"
                aria-label="Emoji"
                value={newEmoji}
                maxLength={8}
                onChange={(e) => setNewEmoji(e.target.value)}
              />
              <input className="input" placeholder="Name, e.g. Tokyo food" value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} />
            </div>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="button" className="btn btn-primary w-full" onClick={save} disabled={saving || accepted.length === 0}>
            <Check size={16} />
            {saving ? "Saving…" : `Save ${accepted.length - repeatOf.size} ${accepted.length - repeatOf.size === 1 ? "place" : "places"}`}
          </button>
        </div>
      </section>

      <section className="h-[40vh] md:h-auto md:flex-1 order-1 md:order-2">
        <MapViewLazy
          className="w-full h-full"
          center={home ?? undefined}
          markers={markers}
          fitKey={fitKey}
          onMarkerClick={(id) => setSelected(id)}
        />
      </section>
    </div>
  );
}

function ReviewRow({
  index,
  row: r,
  selected,
  repeatOf,
  mergeTarget,
  duplicateOf,
  onSelect,
  onChange,
  onChoose,
  onSearch,
}: {
  index: number;
  row: Row;
  selected: boolean;
  repeatOf: number | null;
  mergeTarget: SavedPlaceForImport | null;
  duplicateOf: SavedPlaceForImport | null;
  onSelect: () => void;
  onChange: (p: Partial<Row>) => void;
  onChoose: (candidateKey: string) => void;
  onSearch: (query: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(lookupQuery(r.extracted));
  const chosen = r.candidates.find((c) => c.key === r.chosen) ?? null;

  return (
    <li
      id={`row-${r.key}`}
      className={`card p-3 space-y-2 ${selected ? "ring-2 ring-accent" : ""} ${r.include ? "" : "opacity-60"}`}
      onClick={onSelect}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-2.5 h-4 w-4 accent-[var(--accent)]"
          checked={r.include}
          disabled={!r.chosen}
          aria-label={`Include ${r.name}`}
          onChange={(e) => onChange({ include: e.target.checked })}
        />
        <span className="mt-2 text-xs font-semibold text-ink-3 tabular-nums w-5 text-right">{index + 1}</span>
        <div className="flex-1 min-w-0">
          <input
            className="input !py-1.5 font-semibold"
            value={r.name}
            aria-label="Name to save"
            onChange={(e) => onChange({ name: e.target.value })}
          />
          {(r.extracted.area || r.extracted.note) && (
            <p className="text-xs text-ink-3 mt-1 line-clamp-2">
              {[r.extracted.area, r.extracted.note].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <button
          type="button"
          className="mt-1 p-1.5 rounded-lg text-ink-3 hover:bg-surface-2"
          title="Drop this place"
          aria-label={`Drop ${r.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onChange({ include: false });
          }}
        >
          <X size={16} />
        </button>
      </div>

      <div className="pl-11 text-sm space-y-1.5">
        {r.lookup === "loading" && <p className="text-ink-3 animate-pulse-soft">Looking up…</p>}
        {r.lookup === "error" && <p className="text-danger text-xs">Lookup failed: {r.error}</p>}
        {r.lookup === "done" && !chosen && <p className="text-ink-3 text-xs">No match found. Search again below, or leave it out.</p>}
        {chosen && (
          <div className="flex items-start gap-1.5">
            {!r.confident && <TriangleAlert size={14} className="text-warn mt-0.5 shrink-0" aria-label="Unsure match" />}
            <div className="min-w-0">
              <div className="font-medium truncate">{chosen.name}</div>
              {chosen.address && <div className="text-xs text-ink-3 truncate">{chosen.address}</div>}
            </div>
          </div>
        )}
        {repeatOf != null && <p className="text-xs text-warn">Same place as row {repeatOf}. It is saved once.</p>}
        {duplicateOf && repeatOf == null && (
          <div className="text-xs rounded-lg bg-surface-2 px-2 py-1.5 space-y-1">
            <p>
              Already saved as <span className="font-semibold">{duplicateOf.name}</span>.
            </p>
            <div className="flex gap-3">
              <label className="flex items-center gap-1">
                <input
                  type="radio"
                  checked={mergeTarget?.id === duplicateOf.id}
                  onChange={() => onChange({ mergeInto: duplicateOf.id })}
                />
                Add the list to it
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" checked={!mergeTarget} onChange={() => onChange({ mergeInto: null })} />
                Save as a new place
              </label>
            </div>
          </div>
        )}

        {(r.candidates.length > 1 || r.lookup !== "loading") && (
          <button
            type="button"
            className="text-xs font-semibold text-accent inline-flex items-center gap-1"
            onClick={(e) => {
              e.stopPropagation();
              setOpen((o) => !o);
            }}
          >
            <ChevronDown size={13} className={open ? "rotate-180" : ""} />
            {r.candidates.length > 1 ? `Other matches (${r.candidates.length - 1}) or search again` : "Search again"}
          </button>
        )}
        {open && (
          <div className="space-y-1.5">
            {r.candidates.length > 0 && (
              <ul className="space-y-0.5">
                {r.candidates.map((c) => (
                  <li key={c.key}>
                    <label className="flex items-start gap-2 rounded-lg px-1.5 py-1 hover:bg-surface-2 cursor-pointer">
                      <input type="radio" className="mt-1" checked={c.key === r.chosen} onChange={() => onChoose(c.key)} />
                      <span className="min-w-0">
                        <span className="block text-sm truncate">{c.name}</span>
                        {c.address && <span className="block text-xs text-ink-3 truncate">{c.address}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (query.trim().length >= 2) onSearch(query.trim());
              }}
            >
              <input className="input !py-1.5 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search for this place" />
              <button type="submit" className="btn btn-sm" disabled={r.lookup === "loading"}>
                <Search size={14} />
              </button>
            </form>
          </div>
        )}
      </div>
    </li>
  );
}
