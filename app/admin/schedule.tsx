"use client";

import { api, useAction, useResource } from "../api-client";

import { useRef, useState } from "react";
import { Copy, ExternalLink, UserRound, UsersRound } from "lucide-react";
import type { Admin, ScheduleUpdate } from "../../contracts";
import { Account, Auth, Duration, hourLabel, Issue, Loading } from "../shared";

const days = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const fullDays = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const hoursOfDay = Array.from({ length: 24 }, (_, hour) => hour);
const initialHours = days.map((_, index) => (index < 5 ? hoursOfDay.slice(9, 18) : []));

export default function AdminPage({ login }: { login: boolean }) {
  const { data, error } = useResource<Admin>("admin", true);
  if (data === undefined || (!data && error)) return <Loading error={error} />;
  if (!data) return <Auth role="admin" login={login} />;
  return (
    <>
      {error && (
        <p className="notice" role="alert">
          Не удалось обновить расписание. Ваши правки остались в форме.
        </p>
      )}
      <Editor key={data.id} user={data} />
    </>
  );
}

function Editor({ user }: { user: Admin }) {
  const { busy, error, run, clear } = useAction();
  const [saved, setSaved] = useState<Admin>();
  const latest = saved && saved.scheduleVersion >= user.scheduleVersion ? saved : user;
  const [draft, setDraft] = useState<Omit<ScheduleUpdate, "capacity"> & { capacity: string }>();
  const values = draft ?? {
    hours: latest.schedule?.hours ?? initialHours,
    mode: latest.schedule?.mode ?? "individual",
    capacity: latest.schedule?.mode === "group" ? String(latest.schedule.capacity) : "2",
    expectedAdminId: latest.id,
    scheduleVersion: latest.scheduleVersion,
  };
  const { hours, mode, capacity, scheduleVersion } = values;
  const [day, setDay] = useState(
    Math.max(
      0,
      hours.findIndex((list) => list.length),
    ),
  );
  const selected = hours[day];
  const accountChanged = error?.field === "expectedAdminId";
  const stale =
    accountChanged || scheduleVersion < latest.scheduleVersion || error?.field === "scheduleVersion";

  function edit(patch: Partial<Pick<typeof values, "hours" | "mode" | "capacity">>) {
    setDraft({ ...values, ...patch });
    if (!stale) clear();
  }
  function change(list: number[]) {
    edit({ hours: hours.map((prior, i) => (i === day ? list : prior)) });
  }
  function copy(count: number) {
    edit({ hours: hours.map((prior, i) => (i < count ? selected : prior)) });
  }

  return (
    <main>
      <Account user={user} role="admin" />
      <h1>{user.business || "Моё расписание"}</h1>
      <Duration />
      {latest.slug && <Share key={latest.slug} slug={latest.slug} saved={!draft && latest === saved} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (stale) return;
          void run(async () => {
            const result = await api<Admin>("schedule", {
              expectedAdminId: values.expectedAdminId,
              scheduleVersion,
              mode,
              capacity: mode === "group" ? Number(capacity) : 1,
              hours,
            } satisfies ScheduleUpdate);
            setSaved(result);
            setDraft(undefined);
            window.scrollTo(0, 0);
          });
        }}
      >
        <fieldset className="stack" disabled={busy}>
          <section className="panel stack">
            <h2>Формат записи</h2>
            <div className="pair">
              <button
                type="button"
                aria-pressed={mode === "individual"}
                onClick={() => {
                  edit({ mode: "individual" });
                }}
              >
                <UserRound size={18} />
                Индивидуальный
              </button>
              <button
                type="button"
                aria-pressed={mode === "group"}
                onClick={() => {
                  edit({ mode: "group" });
                }}
              >
                <UsersRound size={18} />
                Групповой
              </button>
            </div>
            {mode === "group" && (
              <label>
                Максимум участников
                <input
                  required
                  type="number"
                  min={1}
                  max={2147483647}
                  name="capacity"
                  value={capacity}
                  onChange={(e) => {
                    edit({ capacity: e.target.value });
                  }}
                />
              </label>
            )}
          </section>
          <section className="panel stack">
            <div>
              <h2>Рабочая неделя</h2>
              <p className="hint">
                Выберите день и часы начала записей. Расписание повторяется каждую неделю.
              </p>
            </div>
            <div className="week">
              {days.map((name, i) => (
                <button key={name} type="button" aria-pressed={day === i} onClick={() => setDay(i)}>
                  {name}
                  <small>{hours[i].length ? hours[i].length + " ч" : "вых."}</small>
                </button>
              ))}
            </div>
            <div className="between">
              <h3>{fullDays[day]}</h3>
              <button
                type="button"
                className="text"
                disabled={!selected.length}
                onClick={() => change([])}
              >
                Сделать выходным
              </button>
            </div>
            <div className="hours">
              {hoursOfDay.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={selected.includes(h)}
                  onClick={() =>
                    change(
                      selected.includes(h)
                        ? selected.filter((t) => t !== h)
                        : [...selected, h].sort((a, b) => a - b),
                    )
                  }
                >
                  {hourLabel(h)}
                </button>
              ))}
            </div>
            <div className="copy-row">
              <span>Применить часы</span>
              <button type="button" className="text" onClick={() => copy(5)}>
                К будням
              </button>
              <button type="button" className="text" onClick={() => copy(7)}>
                Ко всем дням
              </button>
            </div>
            {stale ? (
              <div role="alert" className="notice stack">
                {accountChanged ? (
                  <p>{error.error}</p>
                ) : (
                  <p>
                    Расписание изменилось в другой вкладке. Ваши правки остались в форме. При загрузке
                    актуальной версии они будут сброшены.
                  </p>
                )}
                <button type="button" onClick={() => location.reload()}>
                  Загрузить актуальную версию
                </button>
              </div>
            ) : (
              <Issue error={error} />
            )}
            <button disabled={stale} className="button">
              {busy ? "Сохраняем…" : "Сохранить расписание"}
            </button>
          </section>
        </fieldset>
      </form>
    </main>
  );
}

function Share({ slug, saved }: { slug: string; saved: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [info, setInfo] = useState("");
  const link = location.origin + "/c/" + slug;
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setInfo("Ссылка скопирована");
    } catch {
      ref.current?.select();
      setInfo("Скопируйте выделенную ссылку вручную");
    }
  }
  return (
    <section className="panel stack share">
      <h2 aria-live="polite">{saved ? "Расписание сохранено" : "Ссылка для клиентов"}</h2>
      <div>
        <input
          aria-label="Ссылка на календарь"
          ref={ref}
          value={link}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        {info && (
          <p role="status" className="hint">
            {info}
          </p>
        )}
      </div>
      <div className="pair">
        <button onClick={copy}>
          <Copy size={17} />
          Скопировать
        </button>
        <a className="button" href={link} target="_blank" rel="noopener">
          <ExternalLink size={17} />
          Открыть календарь
        </a>
      </div>
    </section>
  );
}
