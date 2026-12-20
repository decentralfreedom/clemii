// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The frame around every view: a sidebar with the views and the appearance
// on a wide screen, a top bar with a menu that slides over the page on a
// phone (it never pushes the page), and the account menu (the signed-in
// GitHub login and Sign out; Insights has one owner and no sign-up).
import { LayoutDashboard, Link2, LogOut, Menu, Monitor, Moon, Sun, X } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { AppLink } from "@/lib/router";
import { useThemeMode, type ThemeMode } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";

const themeIcons: Record<ThemeMode, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };
const themeNames: Record<ThemeMode, string> = { light: "Light", dark: "Dark", system: "System" };
const nextTheme: Record<ThemeMode, ThemeMode> = { system: "light", light: "dark", dark: "system" };

const focusRing = "focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden";

export function Logo() {
  return (
    <span className="flex items-center gap-2.5 font-semibold tracking-tight">
      <svg aria-hidden viewBox="0 0 32 32" className="size-7"><rect width="32" height="32" rx="8" className="fill-foreground" /><g fill="#30cf43"><rect x="7" y="17" width="4.5" height="9" rx="1.2" /><rect x="13.75" y="12" width="4.5" height="14" rx="1.2" /><rect x="20.5" y="7" width="4.5" height="19" rx="1.2" /></g></svg>
      <span className="text-[15px]">Insights</span>
    </span>
  );
}

function Nav({ path, query, onNavigate }: { path: string; query: string; onNavigate?: () => void }) {
  const items = [
    { href: "/", label: "Dashboard", icon: LayoutDashboard, active: path === "/" || path.startsWith("/metrics/") },
    { href: "/links", label: "Links", icon: Link2, active: path === "/links" },
  ];
  return (
    <nav aria-label="Views" className="flex flex-col gap-0.5">
      {items.map(({ href, label, icon: Icon, active }) => (
        <AppLink key={href} href={`${href}${query}`} aria-current={active ? "page" : undefined} onClick={onNavigate}
          className={cn("flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground", focusRing,
            active && "bg-panel text-foreground shadow-xs ring-1 ring-panel-ring")}>
          <Icon aria-hidden className="size-4" />{label}
        </AppLink>
      ))}
    </nav>
  );
}

function ThemeButton() {
  const [theme, setTheme] = useThemeMode();
  const Icon = themeIcons[theme];
  return (
    <button type="button" onClick={() => setTheme(nextTheme[theme])} aria-label={`Appearance: ${theme}. Change it.`}
      className={cn("flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground", focusRing)}>
      <Icon aria-hidden className="size-4" />{themeNames[theme]}
    </button>
  );
}

/** The sidebar on a wide screen. */
export function Sidebar({ path, query }: { path: string; query: string }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col border-r border-panel-ring px-4 py-5 lg:flex">
      <AppLink href={`/${query}`} className={cn("mb-7 rounded-md px-1.5", focusRing)}><Logo /></AppLink>
      <Nav path={path} query={query} />
      <div className="mt-auto"><ThemeButton /></div>
    </aside>
  );
}

/** The top bar on a phone: the menu slides in over the page. */
export function TopBar({ path, query, login }: { path: string; query: string; login?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-panel-ring bg-page/85 px-2 backdrop-blur lg:hidden">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button" aria-label="Open the menu" className={cn("flex size-10 items-center justify-center rounded-lg text-foreground hover:bg-row-hover", focusRing)}><Menu aria-hidden className="size-5" /></button>
        </DialogTrigger>
        <DialogContent aria-describedby={undefined}
          className="top-0 left-0 flex h-dvh w-[272px] max-w-[85vw] translate-x-0 flex-col gap-0 rounded-none bg-page px-4 py-4 data-[state=closed]:zoom-out-100 data-[state=closed]:slide-out-to-left data-[state=open]:zoom-in-100 data-[state=open]:slide-in-from-left sm:rounded-none">
          <div className="mb-6 flex items-center justify-between">
            <DialogTitle asChild><span className="px-1.5"><Logo /></span></DialogTitle>
            <DialogClose asChild><button type="button" aria-label="Close the menu" className={cn("flex size-9 items-center justify-center rounded-lg hover:bg-row-hover", focusRing)}><X aria-hidden className="size-4" /></button></DialogClose>
          </div>
          <Nav path={path} query={query} onNavigate={() => setOpen(false)} />
          <div className="mt-auto"><ThemeButton /></div>
        </DialogContent>
      </Dialog>
      <AppLink href={`/${query}`} className={cn("rounded-md", focusRing)}><Logo /></AppLink>
      <div className="ml-auto"><AccountMenu login={login} /></div>
    </header>
  );
}

/** Who is signed in, and Sign out. */
export function AccountMenu({ login, className }: { login?: string; className?: string }) {
  const signOut = async () => {
    await api.signOut().catch(() => undefined);
    window.location.assign("/");
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={login ? `Account: @${login}` : "Account"}
          className={cn("flex h-9 items-center gap-2 rounded-full pr-1 pl-1 text-sm text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground sm:pr-3", focusRing, className)}>
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background uppercase">{login?.[0] ?? "?"}</span>
          {login && <span className="hidden sm:inline">@{login}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1.5">
        <div className="px-2.5 pt-1.5 pb-2">
          <p className="text-xs text-muted-foreground">Signed in with GitHub</p>
          <p className="truncate text-sm font-medium">{login ? `@${login}` : "Owner"}</p>
        </div>
        <button type="button" onClick={signOut} className={cn("flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-sm hover:bg-row-hover", focusRing)}>
          <LogOut aria-hidden className="size-4" />Sign out
        </button>
      </PopoverContent>
    </Popover>
  );
}
