// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A draft's go-live plan: how its agent (or the owner) wants it to go live once
// the owner approves it. The owner's Approve states the outcome ("Approve and
// publish", "Approve, goes live 1 Dec at 08:00") and carries it out; its menu
// approves without the plan or changes it, in a dialog with the publish flow's
// choices (publish-flow.tsx). clemii's own step: Ghost has no agents.
import { CalendarClock, Check, ChevronDown, Send } from "lucide-react";
import { useId, useState } from "react";
import type { GoLivePlan } from "@/api/cms.generated";

/** A draft's plan (the API's type includes its absence). */
type Plan = NonNullable<GoLivePlan>;
import { atTime } from "@/components/publish-flow";
import { actorName } from "@/lib/actor-name";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** A plan's time, if it has one that has not passed: a passed time means at once, as the CMS carries it out. */
export const plannedTime = (plan: Pick<Plan, "publishAt">) => {
  const at = plan.publishAt ? new Date(plan.publishAt) : null;
  return at && at.getTime() > Date.now() ? at : null;
};

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** "1 Dec at 08:00", for the Approve button. */
const shortTime = (date: Date) => shortDay.format(date).replace(/, (\d)/, " at $1");

/** The plan in words: as the Approve button says it, and as a sentence for Review and the publish flow. */
export function planWords(plan: Pick<Plan, "publishAt">) {
  const at = plannedTime(plan);
  return at
    ? { action: `Approve, goes live ${shortTime(at)}`, sentence: `Goes live ${atTime(at)} once you approve it` }
    : { action: "Approve and publish", sentence: "Publishes as soon as you approve it" };
}

/** Who set the plan, as the admin names actors: the agent's token, or "you". */
export const planAuthor = (plan: Pick<Plan, "setBy">, login: string) =>
  plan.setBy === `github:${login}` ? "you" : actorName(plan.setBy);

/**
 * The Approve control in the preview's header. Without a plan, the Approve
 * button as before. With one, a split button: the outcome as the action, and a
 * menu to approve without the plan or change it. On a phone the button keeps
 * its icon and one word; its accessible name and title say the whole outcome.
 */
export function ApproveControl({ plan, lapsed, busy, disabled, onApprove, onChangePlan }: {
  plan: Plan | null;
  lapsed: boolean;
  busy: boolean;
  disabled: boolean;
  /** Approves, carrying out the plan or not. */
  onApprove: (withPlan: boolean) => void;
  onChangePlan: () => void;
}) {
  const again = lapsed ? " again" : "";
  if (!plan) {
    // Without a plan the owner publishes from the editor; the plan is the agent's to propose.
    return (
      <Button variant="outline" className="shrink-0" disabled={busy || disabled} onClick={() => onApprove(false)}
        aria-label={`Approve${again}`} title="Lets an agent schedule or publish the post as it is now">
        {/* The narrowest phones have room for one word. One span, so the button's gap stays out of the label. */}
        <span>Approve{lapsed && <span className="max-[359px]:hidden"> again</span>}</span>
      </Button>
    );
  }
  const words = planWords(plan);
  const at = plannedTime(plan);
  const Icon = at ? CalendarClock : Send;
  const label = lapsed ? words.action.replace(/^Approve/, "Approve again") : words.action;
  return (
    <div className="flex min-w-0 shrink items-center">
      <Button
        className="min-w-0 shrink rounded-r-none pr-3 pl-3.5" disabled={busy || disabled} onClick={() => onApprove(true)}
        aria-label={label} title={`${words.sentence}. Approving carries it out.`} data-testid="approve-with-plan"
      >
        <Icon />
        <span className="truncate max-sm:hidden">{label}</span>
        <span className="sm:hidden">Approve</span>
      </Button>
      <PlanMenu busy={busy} disabled={disabled} plan={plan} onApprove={onApprove} onChangePlan={onChangePlan} primary />
    </div>
  );
}

function PlanMenu({ busy, disabled, plan, primary, onApprove, onChangePlan }: {
  busy: boolean;
  /** Approving is not possible now (the contract refuses something); changing the plan still is. */
  disabled: boolean;
  plan: Plan | null; primary?: boolean; onApprove: (withPlan: boolean) => void; onChangePlan: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={primary ? "default" : "outline"} disabled={busy} aria-label="Approval options"
          className={cn("w-8 shrink-0 rounded-l-none px-0!", primary ? "border-l border-primary-foreground/25" : "-ml-px")}
        >
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          {plan ? planWords(plan).sentence : "No go-live plan: approving lets an agent publish it"}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {plan && <DropdownMenuItem disabled={disabled} onSelect={() => onApprove(false)}><Check />Approve only, without going live</DropdownMenuItem>}
        <DropdownMenuItem onSelect={onChangePlan}><CalendarClock />{plan ? "Change go-live…" : "Plan go-live…"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Tomorrow at 08:00: a first suggestion for a time. */
function suggestion() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(8, 0, 0, 0);
  return date;
}

/** The owner sets or removes the plan: publish when approved, at a time, or none. */
export function GoLivePlanDialog({ open, onOpenChange, plan, onSave }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: Plan | null;
  /** Saves the choice: a time, null for when approved, or "none"; answers with a refusal's message. */
  onSave: (choice: Date | null | "none") => Promise<string | undefined>;
}) {
  const id = useId();
  const initial = plan ? (plannedTime(plan) ? "at" : "now") : "none";
  const [choice, setChoice] = useState<"now" | "at" | "none">(initial);
  const [at, setAt] = useState(() => (plan && plannedTime(plan)) || suggestion());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const future = at.getTime() > Date.now();

  const reset = (next: boolean) => {
    if (next) { setChoice(initial); setAt((plan && plannedTime(plan)) || suggestion()); setError(undefined); }
    onOpenChange(next);
  };
  const setDay = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return;
    const next = new Date(at);
    next.setFullYear(year, month - 1, day);
    setAt(next);
  };
  const setTime = (value: string) => {
    const [hours, minutes] = value.split(":").map(Number);
    if (hours === undefined || minutes === undefined || Number.isNaN(hours) || Number.isNaN(minutes)) return;
    const next = new Date(at);
    next.setHours(hours, minutes, 0, 0);
    setAt(next);
  };
  const save = async () => {
    setSaving(true);
    setError(undefined);
    const refused = await onSave(choice === "none" ? "none" : choice === "at" ? at : null);
    setSaving(false);
    if (refused) setError(refused);
    else onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="sm:max-w-md" data-testid="go-live-plan-dialog">
        <DialogHeader>
          <DialogTitle>Go-live plan</DialogTitle>
          <DialogDescription>What happens when you approve this draft.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={choice} onValueChange={(value) => setChoice(value as typeof choice)} className="gap-3">
          <div className="flex items-center gap-2"><RadioGroupItem id={`${id}-now`} value="now" /><Label htmlFor={`${id}-now`}>Publish as soon as I approve</Label></div>
          <div className="flex items-center gap-2"><RadioGroupItem id={`${id}-at`} value="at" /><Label htmlFor={`${id}-at`}>Go live at a set time</Label></div>
          {choice === "at" && (
            <div className="flex gap-2 pl-6">
              <Input aria-label="Go-live date" type="date" className="min-w-0 flex-1" value={`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`} onChange={(event) => setDay(event.target.value)} />
              <Input aria-label="Go-live time" type="time" className="w-28 shrink-0" value={`${pad(at.getHours())}:${pad(at.getMinutes())}`} onChange={(event) => setTime(event.target.value)} />
            </div>
          )}
          <div className="flex items-center gap-2"><RadioGroupItem id={`${id}-none`} value="none" /><Label htmlFor={`${id}-none`}>No plan: approving only approves</Label></div>
        </RadioGroup>
        {choice === "at" && !future && <p className="text-sm text-destructive">Choose a time in the future.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" onClick={() => reset(false)}>Cancel</Button>
          <Button disabled={saving || (choice === "at" && !future)} onClick={() => void save()}>Save plan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
