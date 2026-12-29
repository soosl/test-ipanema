"use client";

import { api, useAction, useResource } from "../../api-client";

import Link from "next/link";
import { use, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type { Booking, CalendarData, Person } from "../../../contracts";
import { Back, dateLabel, Details, Duration, Issue, Loading, timeLabel } from "../../shared";

export default function Calendar({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <Reservation key={slug} slug={slug} />;
}

function Reservation({ slug }: { slug: string }) {
  const calendar = useResource<CalendarData>("calendar/" + encodeURIComponent(slug));
  const client = useResource<Person>("client", true);
  const { busy, run, error, clear } = useAction();
  const [date, setDate] = useState("");
  const [selection, setSelection] = useState<{ start: string; expectedMode: CalendarData["mode"] }>();
  const start = selection?.start;
  const [result, setResult] = useState<Booking>();
  const dates = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const user = client.data;

  if (result)
    return (
      <main className="narrow">
        <section className="panel stack success">
          <Check size={48} />
          <h1>Вы записаны!</h1>
          <h2>{result.title}</h2>
          <p className="date">
            {dateLabel(result.start)} · {timeLabel(result.start)}
          </p>
          <Duration />
          <Link href="/client" className="button">
            Мои записи
          </Link>
          <button
            onClick={() => {
              setResult(undefined);
              clear();
            }}
          >
            К календарю
          </button>
        </section>
      </main>
    );
  if (!calendar.data || user === undefined) return <Loading error={calendar.error || client.error} />;

  const { slots, title, mode, capacity } = calendar.data;
  const schedule = new Map<string, CalendarData["slots"]>();
  for (const slot of slots) {
    const key = dateLabel(slot.start);
    if (!schedule.has(key)) schedule.set(key, []);
    schedule.get(key)!.push(slot);
  }
  const first = slots.find((slot) => slot.remaining > 0);
  const current = schedule.has(date) ? date : first ? dateLabel(first.start) : "";
  const available = schedule.get(current) ?? [];
  const modeChanged = selection && selection.expectedMode !== mode;
  const valid = !modeChanged && available.some((slot) => slot.start === start && slot.remaining > 0);
  const uncertain = error?.status === 0 || (error?.status ?? 0) >= 500;
  const conflict = error?.status === 409;
  function scrollList(direction: number) {
    dates.current?.scrollBy({ left: direction * dates.current.clientWidth, behavior: "smooth" });
  }

  return (
    <main>
      <div className="between">
        <Back />
        <Link href="/client">Мои записи</Link>
      </div>
      <p className="overline">{mode === "group" ? "Групповая запись" : "Индивидуальная запись"}</p>
      <h1>{title}</h1>
      <Duration />
      <section className="panel stack">
        <div className="between">
          <h2>Ближайшие 30 дней</h2>
          <button className="quiet" aria-label="Обновить календарь" onClick={calendar.refresh}>
            <RefreshCw size={18} />
          </button>
        </div>
        <Issue error={calendar.error} />
        {!first ? (
          <p>Свободных мест пока нет. Попробуйте позже или свяжитесь со специалистом.</p>
        ) : (
          <>
            <div className="date-strip">
              <button aria-label="Предыдущие даты" onClick={() => scrollList(-1)}>
                <ChevronLeft size={18} />
              </button>
              <div ref={dates} className="dates">
                {[...schedule].map(([label, daySlots]) => {
                  const when = new Date(daySlots[0].start);
                  const weekday = when.toLocaleDateString("ru-RU", {
                    weekday: "short",
                    timeZone: "Europe/Moscow",
                  });
                  const day = when.toLocaleDateString("ru-RU", {
                    day: "numeric",
                    month: "short",
                    timeZone: "Europe/Moscow",
                  });
                  return (
                    <button
                      key={label}
                      disabled={busy || !daySlots.some((s) => s.remaining > 0)}
                      aria-label={label}
                      aria-pressed={label === current}
                      onClick={() => {
                        if (current !== label) {
                          setDate(label);
                          setSelection(undefined);
                          clear();
                        }
                      }}
                    >
                      {weekday}
                      <small>{day}</small>
                    </button>
                  );
                })}
              </div>
              <button aria-label="Следующие даты" onClick={() => scrollList(1)}>
                <ChevronRight size={18} />
              </button>
            </div>
            <h3 className="date">{current}</h3>
            <div className="slots">
              {available.map((slot) => (
                <button
                  className="slot"
                  key={slot.start}
                  disabled={busy || !slot.remaining}
                  aria-pressed={start === slot.start}
                  onClick={() => {
                    setDate(current);
                    setSelection({ start: slot.start, expectedMode: mode });
                    clear();
                    requestAnimationFrame(() => {
                      form.current?.querySelector("h2")?.focus({ preventScroll: true });
                      form.current?.scrollIntoView({ block: "nearest" });
                    });
                  }}
                >
                  {timeLabel(slot.start)}
                  <small>
                    {!slot.remaining
                      ? "Занято"
                      : mode === "group"
                        ? `Свободно ${slot.remaining} из ${capacity}`
                        : "Свободно"}
                  </small>
                </button>
              ))}
            </div>
          </>
        )}
        {conflict && <Issue error={error} />}
      </section>
      <form
        ref={form}
        className="panel stack booking-form"
        hidden={!start && !conflict}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || !selection) return;
          const body = Object.fromEntries(new FormData(e.currentTarget));
          void run(
            async () => {
              const booking = await api<Booking>("book", { ...body, slug, ...selection });
              setResult(booking);
              setSelection(undefined);
              void client.refresh();
              void calendar.refresh();
              window.scrollTo(0, 0);
            },
            (issue) => {
              if (issue.status === 409) {
                setSelection(undefined);
                void calendar.refresh();
                window.scrollTo(0, 0);
              }
            },
          );
        }}
      >
        <h2 tabIndex={-1}>Подтверждение записи</h2>
        {modeChanged ? (
          <p role="alert" className="notice">
            Формат занятия изменился. Проверьте новые условия и выберите время заново.
          </p>
        ) : valid && start ? (
          <p className="date">
            {mode === "group" ? "Групповая запись" : "Индивидуальная запись"} · {dateLabel(start)} ·{" "}
            {timeLabel(start)}
          </p>
        ) : (
          <p className="notice">Выберите другое свободное время выше.</p>
        )}
        <Details
          key={user?.phone ?? "guest"}
          purpose="book"
          user={user}
          error={conflict || uncertain ? undefined : error}
        />
        {uncertain && (
          <p role="alert" className="notice">
            Не удалось получить подтверждение. Возможно, запись уже создана. Перед повторной попыткой
            проверьте <Link href="/client">Мои записи</Link>. Если потребуется, войдите по указанному
            номеру.
          </p>
        )}
        <button className="button" disabled={busy || !valid}>
          {busy ? "Записываем…" : "Подтвердить запись"}
        </button>
      </form>
    </main>
  );
}
