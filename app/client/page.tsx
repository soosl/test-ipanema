"use client";

import { api, useAction, useResource } from "../api-client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Booking, Person } from "../../contracts";
import { Account, Auth, dateLabel, Duration, Issue, Loading, timeLabel } from "../shared";

export default function ClientPage() {
  const session = useResource<Person>("client", true);
  if (session.data === undefined || session.error) return <Loading error={session.error} />;
  return session.data ? <Visits key={session.data.phone} user={session.data} /> : <Auth role="client" />;
}

function Visits({ user }: { user: Person }) {
  const { data, refresh, error } = useResource<Booking[]>("bookings");
  const [pending, setPending] = useState<number>();
  const { busy, run, error: failure, clear } = useAction();
  const [now, setNow] = useState(() => new Date().toISOString());
  const upcoming = (data ?? [])
    .filter((b) => !b.cancelled && b.start > now)
    .sort((a, b) => a.start.localeCompare(b.start));
  const nextStart = upcoming[0]?.start;
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString());
    // A booking may be more than the browser's maximum timeout away.
    const timer = nextStart
      ? window.setTimeout(tick, Math.min(86_400_000, Date.parse(nextStart) - new Date().getTime() + 1))
      : undefined;
    window.addEventListener("focus", tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
    };
  }, [nextStart, now]);
  if (!data || error) return <Loading error={error} />;
  const history = data
    .filter((b) => b.cancelled || b.start <= now)
    .sort((a, b) => b.start.localeCompare(a.start));

  function card(booking: Booking) {
    const { title, start, id, slug, cancelled } = booking;
    const past = start <= now;
    const active = !cancelled && !past;
    return (
      <article key={id} className="panel stack">
        <div className="between">
          <h2>{title}</h2>
          <span className={active ? "tag active" : "tag"}>
            {cancelled ? "Отменена" : past ? "В архиве" : "Подтверждена"}
          </span>
        </div>
        <p className="date">
          {dateLabel(start)} · {timeLabel(start)}
        </p>
        {active && pending === id ? (
          <>
            <p>Отменить запись на {timeLabel(start)}?</p>
            <Issue error={failure} />
            <div className="pair">
              <button disabled={busy} onClick={() => setPending(undefined)}>
                Оставить
              </button>
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api("cancel", { id });
                    await refresh();
                    setPending(undefined);
                  })
                }
              >
                {busy ? "Отменяем…" : "Да, отменить"}
              </button>
            </div>
          </>
        ) : (
          <div className="between">
            <Link href={"/c/" + slug}>{active ? "Календарь" : "Записаться снова"}</Link>
            {active && (
              <button
                aria-label={`Отменить запись — ${title}, ${dateLabel(start)}, ${timeLabel(start)}`}
                disabled={busy}
                className="text red"
                onClick={() => {
                  clear();
                  setPending(id);
                }}
              >
                Отменить
              </button>
            )}
          </div>
        )}
      </article>
    );
  }
  return (
    <main>
      <Account role="client" user={user} />
      <h1>Мои записи</h1>
      <Duration />
      <div className="stack">
        {upcoming.length ? (
          upcoming.map(card)
        ) : (
          <p className="panel">
            Нет предстоящих записей. Чтобы записаться, откройте ссылку от специалиста.
          </p>
        )}
        {!!history.length && (
          <>
            <h2>История</h2>
            {history.map(card)}
          </>
        )}
      </div>
    </main>
  );
}
