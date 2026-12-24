"use client";

import { ArrowLeft, Clock3, LogOut } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Person, Role } from "../contracts";

type Problem = ApiError & { status: number };

export async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api/" + path, {
    cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw { ...data, status: response.status };
  return data;
}

function problem(reason: unknown): Problem {
  return reason && typeof reason === "object" && "error" in reason
    ? reason as Problem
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
    const handle = () => { void refresh(); };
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
    try { await action(); }
    catch (reason) {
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

export function Issue({ error }: { error?: ApiError }) {
  return error && <div role="alert" className="error">{error.error}</div>;
}

export function Loading({ error }: { error?: Problem }) {
  return <main className="narrow">
    <Back/>
    {error ? <><Issue error={error}/><button className="button" onClick={() => location.reload()}>Обновить</button></>
      : <p role="status">Загрузка…</p>}
  </main>;
}

export function Back() {
  return <Link href="/" className="quiet"><ArrowLeft size={17}/>На главную</Link>;
}

export function Account({ role, user }: { role: Role; user: Person }) {
  const { busy, error, run } = useAction();
  return <>
    <div className="between account">
      <Back/>
      <button className="quiet" disabled={busy} onClick={() => run(async () => {
        await api("logout", { role });
        location.replace(role === "admin" ? "/admin?login=1" : "/client");
      })}><LogOut size={17}/>Выйти</button>
    </div>
    <Issue error={error}/>
    <p className="overline">{user.firstName} {user.lastName} · {user.phone}</p>
  </>;
}

const fields = {
  firstName: ["Имя", "Анна", "given-name"],
  lastName: ["Фамилия", "Орлова", "family-name"],
  business: ["Название бизнеса", "Студия", "organization"],
  phone: ["Телефон", "+7 (999) 123-45-67", "tel"],
  code: ["Код подтверждения", "0000", "one-time-code"],
};

type Purpose = "register" | "login" | "book";
export function Details({ purpose, user, error }: { purpose: Purpose; user?: Person | null; error?: ApiError }) {
  function field(name: keyof typeof fields) {
    const [title, placeholder, autoComplete] = fields[name];
    const invalid = error?.field === name;
    return <label>{title}{name === "business" && <small> (необязательно)</small>}
      <input name={name} placeholder={placeholder} autoComplete={autoComplete}
        defaultValue={name === "code" || name === "business" ? "" : user?.[name]}
        type={name === "phone" ? "tel" : "text"} inputMode={name === "code" ? "numeric" : undefined}
        maxLength={name === "code" ? 4 : name === "business" ? 120 : 80}
        aria-invalid={invalid} required={name !== "business"}/>
      {invalid && <Issue error={error}/>}
    </label>;
  }
  return <>
    {purpose !== "login" && <div className="pair">{field("firstName")}{field("lastName")}</div>}
    {purpose === "register" && field("business")}
    {field("phone")}
    <div>
      {field("code")}
      <p className="hint">Тестовый код <b>0000</b>. SMS не отправляется. Используйте вымышленные данные.</p>
    </div>
    {(!error?.field || !(error.field in fields)) && <Issue error={error}/>}
  </>;
}

export function Auth({ role, login = true }: { role: Role; login?: boolean }) {
  const [register, setRegister] = useState(!login);
  const { busy, error, run, clear } = useAction();
  const client = role === "client";
  return <main className="narrow">
    <Back/>
    <h1>{client ? "Мои записи" : register ? "Создать календарь" : "Вход для бизнеса"}</h1>
    <p className="subtitle">{client ? "Введите номер, который указали при записи."
      : register ? "Зарегистрируйтесь, чтобы настроить расписание." : "Войдите по номеру администратора."}</p>
    <form className="panel stack" onSubmit={e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.currentTarget));
      void run(async () => {
        await api(register ? "register" : "login", { ...body, role });
        location.replace("/" + role);
      });
    }}>
      <Details purpose={register ? "register" : "login"} error={error}/>
      <button className="button" disabled={busy}>{busy ? "Проверяем…" : register ? "Зарегистрироваться" : "Войти"}</button>
    </form>
    {!client && <div className="switch">
      {register ? "Уже есть календарь?" : "Впервые здесь?"}{" "}
      <button className="text" disabled={busy} onClick={() => { clear(); setRegister(!register); }}>
        {register ? "Войти" : "Зарегистрироваться"}
      </button>
    </div>}
  </main>;
}

export function Duration() {
  return <p className="duration"><Clock3 size={16}/>60 минут · Время московское (UTC+3)</p>;
}

export const dateLabel = (start: string) => new Date(start).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow", weekday: "short", day: "numeric", month: "long", year: "numeric",
});
export const timeLabel = (start: string) => new Date(start).toLocaleTimeString("ru-RU", {
  timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit",
});
export const hourLabel = (hour: number) => String(hour).padStart(2, "0") + ":00";
