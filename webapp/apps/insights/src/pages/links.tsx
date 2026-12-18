// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Every tracked link with its go.clemii.com short link: copy it, see its
// clicks and downloads over the range, make a new one with the CMS's own
// rules (@clemii/links), give an old link its short code, archive one.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, Link2, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { needsWho, sharedOn, sharedOnValues, type SharedOn } from "@clemii/links";
import { draftProblems, emptyDraft, type Draft } from "@/lib/link-form";
import { Block, EmptyState } from "@/components/block";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, ApiError, type Link, type Range } from "@/lib/api";
import { formatDay, formatShown, formatWindow } from "@/lib/format";
import { cn } from "@/lib/utils";

const placeNames: Record<SharedOn, string> = {
  reddit: "Reddit", linkedin: "LinkedIn", x: "X", hackernews: "Hacker News", producthunt: "Product Hunt", bluesky: "Bluesky",
  youtube: "YouTube", newsletter: "Newsletter", email: "Email", creator: "Creator", partner: "Partner", ad: "Ad",
};

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Copied.", { description: text });
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Copying was not allowed: select the link and copy it.");
    }
  };
  return (
    <Button type="button" variant="ghost" size="icon-sm" onClick={copy} aria-label={copied ? "Copied" : label} title={label}>
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}

type SortKey = "createdAt" | "name" | "clicks" | "downloads";
const numeric = (value: Link["clicks"]) => (value === null ? -1 : value === "<5" ? 2.5 : value);

function SortHeader({ label, sortKey, sort, setSort, align = "left" }: { label: string; sortKey: SortKey; sort: { key: SortKey; descending: boolean }; setSort: (key: SortKey) => void; align?: "left" | "right" }) {
  const active = sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
  return (
    <TableHead scope="col" className={cn("h-9 whitespace-nowrap", align === "right" && "text-right")} aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => setSort(sortKey)} className={cn("inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden", active && "text-foreground")}>
        {label}<Icon aria-hidden className={cn("size-3.5", !active && "opacity-50")} />
      </button>
    </TableHead>
  );
}

function ShortLink({ link, onShorten }: { link: Link; onShorten: (link: Link) => void }) {
  if (link.shortUrl) {
    return (
      <span className="flex min-w-0 items-center gap-1">
        <a href={link.shortUrl} target="_blank" rel="noreferrer" className="truncate font-medium text-foreground underline-offset-4 hover:underline">{link.shortUrl.replace(/^https:\/\//, "")}</a>
        <CopyButton text={link.shortUrl} label={`Copy ${link.shortUrl}`} />
      </span>
    );
  }
  if (link.archivedAt) return <span className="text-muted-foreground">none</span>;
  return <Button variant="outline" size="sm" onClick={() => onShorten(link)}>Give a short link</Button>;
}

function ArchiveButton({ link, onArchive }: { link: Link; onArchive: (link: Link) => void }) {
  if (link.archivedAt) return <Badge variant="secondary">Archived</Badge>;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Archive "${link.name}"`} title="Archive"><Archive /></Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive "{link.name}"?</AlertDialogTitle>
          <AlertDialogDescription>
            It leaves this list and keeps its numbers. {link.shortUrl ? `${link.shortUrl.replace(/^https:\/\//, "")} keeps leading to the website, and its code is never given to another link.` : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => onArchive(link)}>Archive</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function LinksPage({ range }: { range: Range }) {
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [sort, setSortState] = useState<{ key: SortKey; descending: boolean }>({ key: "createdAt", descending: true });
  const setSort = (key: SortKey) => setSortState((current) => ({ key, descending: current.key === key ? !current.descending : key !== "name" }));
  const query = useQuery({ queryKey: ["links", range, archived], queryFn: () => api.links(range, archived) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["links"] });
  const failed = (error: unknown) => toast.error(error instanceof ApiError ? error.message : "The change was not saved.");
  const archive = useMutation({ mutationFn: (link: Link) => api.archiveLink(link.id), onSuccess: async (link) => { await refresh(); toast.success(`Archived "${link.name}".`); }, onError: failed });
  const shorten = useMutation({ mutationFn: (link: Link) => api.shortenLink(link.id), onSuccess: async (link) => { await refresh(); toast.success("Short link given.", { description: link.shortUrl ?? undefined }); }, onError: failed });

  const links = useMemo(() => {
    const rows = [...(query.data?.links ?? [])];
    const value = (link: Link) => (sort.key === "name" ? link.name.toLowerCase() : sort.key === "createdAt" ? link.createdAt : numeric(link[sort.key]));
    rows.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      const order = x < y ? -1 : x > y ? 1 : 0;
      return sort.descending ? -order : order;
    });
    return rows;
  }, [query.data, sort]);

  const window = query.data?.window ?? null;
  return (
    <div className="flex flex-col gap-5">
      <div className="-mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">Tracked links and their go.clemii.com short links. Clicks and downloads follow the date range.</p>
        <Button onClick={() => setCreating(true)}><Plus /> New link</Button>
      </div>
      <Block id="links" title={archived ? "All links, archived too" : "Links in use"}
        description={window ? `Clicks and downloads ${formatWindow(window)}, US Pacific days` : query.isSuccess ? "No days counted for this range yet." : undefined}
        actions={(
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
            Show archived
          </label>
        )}
        limits="Clicks are page views that arrived through the link on its page; downloads are downloads through it. Both are campaign totals for a public placement, shown exactly, except email links: one reader each, so 1 to 4 shows as <5. A short code is never changed or given to another link, archived or not.">
        {query.isPending ? <div className="flex flex-col gap-2">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-12 w-full" />)}</div>
          : query.isError ? <EmptyState message={query.error instanceof ApiError ? query.error.message : "The links could not be read."} />
            : !links.length ? <EmptyState message="No links yet. Make one with New link." />
              : (
                <>
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <SortHeader label="Link" sortKey="name" sort={sort} setSort={setSort} />
                          <TableHead scope="col" className="h-9">Short link</TableHead>
                          <TableHead scope="col" className="h-9">Campaign</TableHead>
                          <SortHeader label="Made" sortKey="createdAt" sort={sort} setSort={setSort} />
                          <SortHeader label="Clicks" sortKey="clicks" sort={sort} setSort={setSort} align="right" />
                          <SortHeader label="Downloads" sortKey="downloads" sort={sort} setSort={setSort} align="right" />
                          <TableHead scope="col" className="h-9 w-10"><span className="sr-only">Archive</span></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {links.map((link) => (
                          <TableRow key={link.id} data-link={link.shortCode ?? link.id} className={cn(link.archivedAt && "text-muted-foreground")}>
                            <TableHead scope="row" className="max-w-64 py-2.5 font-normal text-foreground">
                              <span className="block truncate font-medium">{link.name}</span>
                              <span className="block truncate text-xs text-muted-foreground">{placeNames[link.sharedOn]} · {link.path}</span>
                            </TableHead>
                            <TableCell className="max-w-56 py-2.5"><ShortLink link={link} onShorten={(row) => shorten.mutate(row)} /></TableCell>
                            <TableCell className="py-2.5">
                              <span className="block">{link.campaign}</span>
                              {link.content && <span className="block text-xs text-muted-foreground">{link.content}</span>}
                            </TableCell>
                            <TableCell className="tabular py-2.5 whitespace-nowrap">{formatDay(link.createdAt.slice(0, 10), true)}</TableCell>
                            <TableCell className="tabular py-2.5 text-right">{formatShown(link.clicks)}</TableCell>
                            <TableCell className="tabular py-2.5 text-right font-medium">{formatShown(link.downloads)}</TableCell>
                            <TableCell className="py-2.5 text-right"><ArchiveButton link={link} onArchive={(row) => archive.mutate(row)} /></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <ul className="flex flex-col divide-y md:hidden" aria-label="Links">
                    {links.map((link) => (
                      <li key={link.id} data-link={link.shortCode ?? link.id} className="flex flex-col gap-1.5 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{link.name}</p>
                            <p className="truncate text-xs text-muted-foreground">{placeNames[link.sharedOn]} · {link.path} · {link.campaign}{link.content ? ` · ${link.content}` : ""}</p>
                          </div>
                          <ArchiveButton link={link} onArchive={(row) => archive.mutate(row)} />
                        </div>
                        <ShortLink link={link} onShorten={(row) => shorten.mutate(row)} />
                        <p className="tabular text-sm text-muted-foreground">
                          <span className="font-medium text-foreground">{formatShown(link.clicks)}</span> clicks · <span className="font-medium text-foreground">{formatShown(link.downloads)}</span> downloads · made {formatDay(link.createdAt.slice(0, 10), true)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
      </Block>
      <NewLinkDialog open={creating} onOpenChange={setCreating} onCreated={refresh} />
    </div>
  );
}

function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {problem ? <p id={`${id}-problem`} className="text-sm text-destructive" role="alert">{problem}</p> : hint ? <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function NewLinkDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [touched, setTouched] = useState(false);
  const [made, setMade] = useState<Link | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const problems = draftProblems(draft);
  const valid = !Object.keys(problems).length;
  const create = useMutation({
    mutationFn: () => api.createLink({
      name: draft.name.trim(), path: draft.path.trim(), sharedOn: draft.sharedOn as SharedOn, campaign: draft.campaign.trim().toLowerCase(),
      ...(draft.sharedOn && needsWho(draft.sharedOn) ? { who: draft.who.trim().toLowerCase() } : {}),
      ...(draft.content.trim() ? { content: draft.content.trim().toLowerCase() } : {}),
      ...(draft.shortCode.trim() ? { shortCode: draft.shortCode.trim().toLowerCase() } : {}),
    }),
    onSuccess: (link) => { setMade(link); onCreated(); },
    onError: (error) => setRefusal(error instanceof ApiError ? error.message : "The link was not made."),
  });
  const set = (field: keyof Draft) => (value: string) => { setDraft((current) => ({ ...current, [field]: value })); setRefusal(null); };
  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) { setDraft(emptyDraft); setTouched(false); setMade(null); setRefusal(null); create.reset(); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (valid) create.mutate();
  };
  const show = (field: keyof Draft) => (touched ? problems[field] : undefined);
  const preset = draft.sharedOn ? sharedOn[draft.sharedOn] : undefined;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        {made ? (
          <>
            <DialogHeader>
              <DialogTitle>Your link is ready</DialogTitle>
              <DialogDescription>Share the short link; it leads to {made.path} with the campaign tags.</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3" data-made={made.shortCode}>
              <Link2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-lg font-semibold">{made.shortUrl?.replace(/^https:\/\//, "") ?? made.url}</span>
              <CopyButton text={made.shortUrl ?? made.url ?? ""} label="Copy the short link" />
            </div>
            {made.url && <p className="text-xs break-all text-muted-foreground">{made.url}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={() => { setMade(null); setDraft(emptyDraft); setTouched(false); create.reset(); }}>Make another</Button>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>New link</DialogTitle>
              <DialogDescription>Where you share it decides its source; the campaign groups links in the numbers.</DialogDescription>
            </DialogHeader>
            <Field id="link-name" label="Name" hint="What it is for, e.g. r/macapps launch post." problem={show("name")}>
              <Input id="link-name" value={draft.name} maxLength={120} onChange={(event) => set("name")(event.target.value)} aria-invalid={Boolean(show("name"))} />
            </Field>
            <Field id="link-path" label="Leads to" hint="A path on clemii.com, e.g. / or /blog/dictate-on-mac." problem={show("path")}>
              <Input id="link-path" value={draft.path} maxLength={300} onChange={(event) => set("path")(event.target.value)} aria-invalid={Boolean(show("path"))} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="link-place" label="Shared on" problem={show("sharedOn")}>
                <Select value={draft.sharedOn} onValueChange={(value) => set("sharedOn")(value)}>
                  <SelectTrigger id="link-place" aria-invalid={Boolean(show("sharedOn"))}><SelectValue placeholder="Choose a place" /></SelectTrigger>
                  <SelectContent>
                    {sharedOnValues.map((place) => <SelectItem key={place} value={place}>{placeNames[place]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              {draft.sharedOn && needsWho(draft.sharedOn) && (
                <Field id="link-who" label={draft.sharedOn === "ad" ? "Advertiser" : draft.sharedOn === "partner" ? "Partner" : "Creator"} hint="Lowercase words joined by hyphens, e.g. creator-anna." problem={show("who")}>
                  <Input id="link-who" value={draft.who} maxLength={60} onChange={(event) => set("who")(event.target.value)} aria-invalid={Boolean(show("who"))} />
                </Field>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="link-campaign" label="Campaign" hint="e.g. launch-2026-12" problem={show("campaign")}>
                <Input id="link-campaign" value={draft.campaign} maxLength={60} onChange={(event) => set("campaign")(event.target.value)} aria-invalid={Boolean(show("campaign"))} />
              </Field>
              <Field id="link-content" label="Content (optional)" hint="Which spot, e.g. video-description" problem={show("content")}>
                <Input id="link-content" value={draft.content} maxLength={60} onChange={(event) => set("content")(event.target.value)} aria-invalid={Boolean(show("content"))} />
              </Field>
            </div>
            <Field id="link-code" label="Short code (optional)" hint={<>go.clemii.com/<b>{draft.shortCode.trim().toLowerCase() || "6 random characters"}</b>. Never changed or reused.</>} problem={show("shortCode")}>
              <Input id="link-code" value={draft.shortCode} maxLength={48} onChange={(event) => set("shortCode")(event.target.value)} aria-invalid={Boolean(show("shortCode"))} />
            </Field>
            {preset && (
              <p className="text-xs text-muted-foreground">
                Tags: utm_source={preset.source ?? (draft.who.trim().toLowerCase() || "…")}, utm_medium={preset.medium}, utm_campaign={draft.campaign.trim().toLowerCase() || "…"}{draft.content.trim() ? `, utm_content=${draft.content.trim().toLowerCase()}` : ""}
              </p>
            )}
            {refusal && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{refusal}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
              <Button type="submit" disabled={create.isPending}>{create.isPending ? "Making…" : "Make link"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
