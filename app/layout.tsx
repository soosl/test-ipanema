import "@fontsource-variable/manrope";
import type { Metadata } from "next";
import Link from "next/link";
import Help from "./help";
import "./globals.css";

export const metadata: Metadata = {
  title: "Слоты — онлайн-запись",
  description: "Настройте расписание для клиентов и управляйте записями.",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <header>
          <div className="topbar">
            <Link className="brand" href="/" aria-label="Слоты — на главную">
              <span className="mark" aria-hidden="true" />
              Слоты
            </Link>
            <Help />
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
