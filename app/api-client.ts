"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError } from "../contracts";

export type Problem = ApiError & { status: number };

export async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api/" + path, {
    cache: "no-store",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  if (!response.ok) throw { ...data, status: response.status };
  return data;
}

function problem(reason: unknown): Problem {
  return reason && typeof reason === "object" && "error" in reason
    ? (reason as Problem)
    : { status: 0, error: "Нет связи с сервером. Проверьте подключение и обновите страницу." };
}

export function useResource<T>(path: string, optional = false) {
  const [data, setData] = useState<T | null>();
  const [error, setError] = useState<Problem>();
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await api<T>(path);
      if (request.current === id) {
        setData(result);
        setError(undefined);
      }
    } catch (e) {
      if (request.current !== id) return;
      const issue = problem(e);
      if (optional && issue.status === 401) {
        setData(null);
        setError(undefined);
      } else setError(issue);
    }
  }, [path, optional]);
  useEffect(() => {
    const handle = () => {
      void refresh();
    };
    queueMicrotask(handle);
    window.addEventListener("focus", handle);
    window.addEventListener("pageshow", handle);
    return () => {
      window.removeEventListener("focus", handle);
      window.removeEventListener("pageshow", handle);
    };
  }, [refresh]);
  return { data, error, refresh };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const active = useRef(false);
  async function run(action: () => Promise<void>, failed?: (issue: Problem) => void) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      const issue = problem(reason);
      setError(issue);
      failed?.(issue);
    } finally {
      setBusy(false);
      active.current = false;
    }
  }
  return { busy, error, run, clear: () => setError(undefined) };
}
