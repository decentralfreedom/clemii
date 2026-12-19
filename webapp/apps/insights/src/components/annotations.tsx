// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The annotations on every chart's time axis: the owner adds, edits and
// deletes them here (the CMS stores them and logs each change).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TrendBadge } from "@/components/ui/trend-badge";
import { api, ApiError, type Annotation, type Dashboard } from "@/lib/api";
import { formatChange, formatDay, formatShown } from "@/lib/format";

const today = () => new Date().toISOString().slice(0, 10);

function AnnotationForm({ initial, submitLabel, onSubmit, onCancel, busy }: {
  initial: { date: string; title: string }; submitLabel: string; busy: boolean;
  onSubmit: (value: { date: string; title: string }) => void; onCancel?: () => void;
}) {
  const [date, setDate] = useState(initial.date);
  const [title, setTitle] = useState(initial.title);
  const problem = title.trim().length > 80 ? "At most 80 characters." : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || problem) return;
    onSubmit({ date, title: title.trim() });
  };
  const id = initial.title ? "edit" : "new";
  return (
    <form onSubmit={submit} className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-2 sm:grid-cols-[150px_minmax(0,1fr)_auto]" aria-label={submitLabel}>
      <div className="flex flex-col gap-1">
        <span className="flex items-baseline justify-between gap-2">
          <Label htmlFor={`${id}-annotation-date`} className="text-xs text-muted-foreground">Day (UTC)</Label>
          {/* The picker writes the day in the browser's own format; this is the dashboard's. */}
          <span aria-hidden className="tabular text-xs text-muted-foreground" data-day-hint>{/^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDay(date, true) : ""}</span>
        </span>
        <Input id={`${id}-annotation-date`} type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-annotation-title`} className="text-xs text-muted-foreground">What happened</Label>
        <Input id={`${id}-annotation-title`} required maxLength={80} placeholder="e.g. Newsletter sent" value={title} onChange={(event) => setTitle(event.target.value)} aria-invalid={Boolean(problem)} />
      </div>
      <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
        <Button type="submit" disabled={busy || !title.trim() || Boolean(problem)}>{submitLabel}</Button>
        {onCancel && <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** Download clicks before and after an annotation: the same days on each side, from its day on, on US Pacific days (the website's). */
function ImpactLine({ impact }: { impact: Dashboard["impacts"][number]["downloadClicks"] }) {
  if (!impact) return null;
  const change = formatChange(impact.change);
  const after = impact.days === 1 ? "on the day" : `in the ${impact.days} days from it`;
  const before = impact.days === 1 ? "the day before" : `in the ${impact.days} days before`;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground" data-impact>
      <span>Download clicks: <span className="tabular font-medium text-foreground">{formatShown(impact.after.value)}</span> {after}, against <span className="tabular font-medium text-foreground">{formatShown(impact.before.value)}</span> {before} (US Pacific days)</span>
      {change && <TrendBadge direction={change.direction} value={change.percent ? `${change.delta} · ${change.percent}` : change.delta} />}
    </p>
  );
}

export function Annotations({ annotations, impacts = [] }: { annotations: Annotation[]; impacts?: Dashboard["impacts"] }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const failed = (error: unknown) => toast.error(error instanceof ApiError ? error.message : "The change was not saved.");
  const create = useMutation({ mutationFn: api.createAnnotation, onSuccess: async (row) => { await refresh(); toast.success(`Marked ${formatDay(row.date, true)}.`); }, onError: failed });
  const edit = useMutation({ mutationFn: ({ id, ...input }: { id: string; date: string; title: string }) => api.editAnnotation(id, input), onSuccess: async () => { setEditing(null); await refresh(); }, onError: failed });
  const remove = useMutation({ mutationFn: api.deleteAnnotation, onSuccess: async () => { await refresh(); toast.success("Annotation deleted."); }, onError: failed });
  const sorted = [...annotations].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="flex flex-col gap-4">
      <AnnotationForm key={create.isSuccess ? create.data?.id : "new"} initial={{ date: today(), title: "" }} submitLabel="Add annotation" busy={create.isPending} onSubmit={(value) => create.mutate(value)} />
      {sorted.length ? (
        <ul className="flex flex-col divide-y" aria-label="Annotations">
          {sorted.map((annotation) => (
            <li key={annotation.id} className="py-2.5">
              {editing === annotation.id ? (
                <AnnotationForm initial={annotation} submitLabel="Save" busy={edit.isPending} onCancel={() => setEditing(null)} onSubmit={(value) => edit.mutate({ id: annotation.id, ...value })} />
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm">
                      <span className="tabular mr-2 text-muted-foreground">{formatDay(annotation.date, true)}</span>
                      <span className="font-medium">{annotation.title}</span>
                    </p>
                    <ImpactLine impact={impacts.find((impact) => impact.annotationId === annotation.id)?.downloadClicks ?? null} />
                  </div>
                  <span className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit "${annotation.title}"`} onClick={() => setEditing(annotation.id)}><Pencil /></Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete "${annotation.title}"`}><Trash2 /></Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete this annotation?</AlertDialogTitle>
                          <AlertDialogDescription>"{annotation.title}" on {formatDay(annotation.date, true)} leaves every chart. The CMS's History keeps a record of it.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction onClick={() => remove.mutate(annotation.id)}>Delete</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No annotations yet.</p>}
    </div>
  );
}
