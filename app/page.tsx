import { ArrowRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { CalendarArt, ClockArt } from "./art";

export default function Home() {
  return (
    <main className="home">
      <h1>Онлайн-запись</h1>
      <p className="lead">Выберите, как хотите продолжить</p>
      <div className="choices">
        <section className="choice business">
          <CalendarArt />
          <h2>Для бизнеса</h2>
          <p>Настройте расписание и принимайте записи по персональной ссылке.</p>
          <Link className="button" href="/admin">
            Создать календарь <ArrowRight size={20} />
          </Link>
          <div className="caption">
            Уже есть календарь?{" "}
            <Link href="/admin?login=1">
              Войти <ChevronRight size={15} />
            </Link>
          </div>
        </section>
        <section className="choice customer">
          <ClockArt />
          <h2>Для клиентов</h2>
          <p>Посмотрите свои записи у разных специалистов или отмените визит.</p>
          <Link className="button" href="/client">
            Мои записи <ArrowRight size={20} />
          </Link>
          <div className="caption">Для записи нужна ссылка от специалиста</div>
        </section>
      </div>
    </main>
  );
}
