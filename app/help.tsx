"use client";

import { CircleHelp, X } from "lucide-react";
import { useRef } from "react";

export default function Help() {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className="quiet" onClick={() => ref.current?.showModal()}>
        <CircleHelp size={18} />
        Как это работает?
      </button>
      <dialog ref={ref} aria-labelledby="help-title">
        <div className="between">
          <h2 id="help-title">Как это работает?</h2>
          <button className="quiet" aria-label="Закрыть" onClick={() => ref.current?.close()}>
            <X />
          </button>
        </div>
        <h3>Для бизнеса</h3>
        <p>
          Создайте календарь и выберите рабочие часы. Сохраните расписание и отправьте ссылку клиентам.
        </p>
        <h3>Для клиентов</h3>
        <p>
          Откройте ссылку от специалиста, выберите время и подтвердите телефон. В «Моих записях» можно
          посмотреть или отменить запись.
        </p>
        <p className="notice">
          Это демоверсия. SMS не отправляются. Код для всех номеров — 0000. Используйте вымышленные
          данные.
        </p>
      </dialog>
    </>
  );
}
