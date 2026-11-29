"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  ShoppingCart,
  Package,
  BookOpen,
  History,
  Settings,
  Sun,
  Moon,
  MapPin,
  Download,
  X,
  ChevronDown,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProvider";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const NAV_ITEMS = [
  { href: "/plan", label: "Plan", icon: CalendarDays },
  { href: "/shop", label: "Shop", icon: ShoppingCart },
  { href: "/pantry", label: "Pantry", icon: Package },
  { href: "/recipes", label: "Recipes", icon: BookOpen },
  { href: "/history", label: "History", icon: History },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { users, activeUser, setActiveUserId, activeStore, theme, toggleTheme } =
    useApp();

  const [memberMenuOpen, setMemberMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const dismissed = window.localStorage.getItem("stow_install_dismissed") === "1";
    if (dismissed) {
      setBannerDismissed(true);
      return;
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const ua = window.navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);
    if (isIos) {
      setShowIosTip(true);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const dismissInstall = () => {
    setBannerDismissed(true);
    setDeferredPrompt(null);
    setShowIosTip(false);
    window.localStorage.setItem("stow_install_dismissed", "1");
  };

  const triggerInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    dismissInstall();
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)] pb-24">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/plan"
              className="flex items-center gap-2 font-bold tracking-tight text-base"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
                S
              </span>
              <span>Stow</span>
            </Link>

            {activeStore && (
              <Link
                href="/settings#store"
                className="hidden sm:inline-flex max-w-[190px] items-center gap-1 truncate rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                title={`${activeStore.name} (${activeStore.location})`}
              >
                <MapPin className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{activeStore.name.split(" ")[0]} · {activeStore.location.split(",")[0]}</span>
              </Link>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Household Member Switcher */}
            {activeUser && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMemberMenuOpen((v) => !v)}
                  aria-label="Switch household member"
                  data-testid="member-switcher"
                  className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-semibold hover:border-emerald-500/50"
                >
                  <span>{activeUser.avatarEmoji}</span>
                  <span className="max-w-[76px] truncate">{activeUser.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                </button>

                {memberMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMemberMenuOpen(false)}
                    />
                    <div className="absolute right-0 z-50 mt-1.5 w-52 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl">
                      <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                        Active Member
                      </div>
                      {users.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setActiveUserId(u.id);
                            setMemberMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm transition ${
                            u.id === activeUser.id
                              ? "bg-emerald-50 font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span>{u.avatarEmoji}</span>
                            <span>{u.name}</span>
                          </span>
                          <span className="text-[10px] uppercase text-[var(--text-secondary)]">
                            {u.role}
                          </span>
                        </button>
                      ))}
                      <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
                        <Link
                          href="/settings#household"
                          onClick={() => setMemberMenuOpen(false)}
                          className="block rounded-xl px-2.5 py-1.5 text-xs font-medium text-emerald-600 hover:bg-[var(--bg-subtle)] dark:text-emerald-400"
                        >
                          Manage Members →
                        </Link>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            <Link
              href="/settings"
              aria-label="Settings"
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
                pathname.startsWith("/settings")
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Optional PWA Install Helper */}
      {!bannerDismissed && (deferredPrompt || showIosTip) && (
        <div className="mx-auto mt-2 max-w-2xl px-4">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-50/80 px-3.5 py-2 text-xs text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
            <div className="flex items-center gap-2">
              <Download className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              {deferredPrompt ? (
                <span>Install Stow as an app for offline aisle access.</span>
              ) : (
                <span>
                  Install Stow on iOS: tap <strong>Share</strong> →{" "}
                  <strong>Add to Home Screen</strong>.
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {deferredPrompt && (
                <button
                  type="button"
                  onClick={triggerInstall}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                >
                  Install
                </button>
              )}
              <button
                type="button"
                onClick={dismissInstall}
                aria-label="Dismiss install prompt"
                className="p-1 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-2xl px-4 py-4">{children}</main>

      {/* 5-Tab Bottom Navigation */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active =
              pathname === href ||
              (href === "/plan" && pathname === "/") ||
              (href !== "/plan" && pathname.startsWith(href));
            return (
              <Link
                key={href}
                href={href}
                className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition ${
                  active
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? "stroke-[2.4]" : "stroke-[1.8]"}`} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
