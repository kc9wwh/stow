"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { parseWeekStartDay, type WeekStartDay } from "@/lib/format";

export interface HouseholdMember {
  id: string;
  name: string;
  avatarEmoji: string;
  avatarColor: string;
  role: "leader" | "member";
}

export interface ActiveStoreSummary {
  id: string;
  slug: string;
  name: string;
  location: string;
}

export interface AIStatusSummary {
  providerId: "gemini" | "mock";
  displayName: string;
  isMock: boolean;
  keySource: "settings" | "env" | "none";
  maskedKey: string | null;
  model: string;
}

interface ToastMessage {
  id: string;
  text: string;
  tone: "success" | "error" | "info";
}

interface AppContextValue {
  users: HouseholdMember[];
  activeUser: HouseholdMember | null;
  setActiveUserId: (id: string) => void;
  activeStore: ActiveStoreSummary | null;
  aiStatus: AIStatusSummary | null;
  weekStartDay: WeekStartDay;
  theme: "light" | "dark";
  toggleTheme: () => void;
  refreshContext: () => Promise<void>;
  notify: (text: string, tone?: "success" | "error" | "info") => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [users, setUsers] = useState<HouseholdMember[]>([]);
  const [activeUserId, setActiveUserIdState] = useState<string>("");
  const [activeStore, setActiveStore] = useState<ActiveStoreSummary | null>(null);
  const [aiStatus, setAiStatus] = useState<AIStatusSummary | null>(null);
  const [weekStartDay, setWeekStartDay] = useState<WeekStartDay>(1);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (text: string, tone: "success" | "error" | "info" = "success") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, text, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    []
  );

  const refreshContext = useCallback(async () => {
    try {
      const [usersRes, healthRes] = await Promise.all([
        fetch("/api/users", { cache: "no-store" }),
        fetch("/api/health", { cache: "no-store" }),
      ]);
      if (usersRes.ok) {
        const data = await usersRes.json();
        const list = (data.users ?? []) as HouseholdMember[];
        setUsers(list);
        const savedId =
          typeof window !== "undefined"
            ? window.localStorage.getItem("stow_active_user_id")
            : null;
        const matched = list.find((u) => u.id === savedId) ?? list[0] ?? null;
        if (matched) {
          setActiveUserIdState(matched.id);
          if (typeof window !== "undefined") {
            window.localStorage.setItem("stow_active_user_id", matched.id);
          }
        }
      }
      if (healthRes.ok) {
        const h = await healthRes.json();
        if (h.activeStore) setActiveStore(h.activeStore);
        if (h.ai) setAiStatus(h.ai);
        if (h.weekStartDay !== undefined) {
          setWeekStartDay(parseWeekStartDay(h.weekStartDay, 1));
        }
      }
    } catch {
      // Offline resilient: keep existing context state
    }
  }, []);

  useEffect(() => {
    refreshContext();
  }, [refreshContext]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("stow_theme");
    const prefersDark =
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initial =
      saved === "dark" || saved === "light"
        ? saved
        : prefersDark
          ? "dark"
          : "light";
    setTheme(initial);
    document.documentElement.classList.toggle("dark", initial === "dark");
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      if (typeof window !== "undefined") {
        window.localStorage.setItem("stow_theme", next);
      }
      document.documentElement.classList.toggle("dark", next === "dark");
      return next;
    });
  }, []);

  const setActiveUserId = useCallback((id: string) => {
    setActiveUserIdState(id);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("stow_active_user_id", id);
    }
  }, []);

  const activeUser = users.find((u) => u.id === activeUserId) ?? users[0] ?? null;

  return (
    <AppContext.Provider
      value={{
        users,
        activeUser,
        setActiveUserId,
        activeStore,
        aiStatus,
        weekStartDay,
        theme,
        toggleTheme,
        refreshContext,
        notify,
      }}
    >
      {children}
      {/* Toast Stack */}
      <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg backdrop-blur transition-all ${
              t.tone === "error"
                ? "bg-rose-600 text-white"
                : t.tone === "info"
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "bg-emerald-600 text-white"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
