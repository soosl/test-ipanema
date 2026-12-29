import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { fixture } from "../tests/fixture";

const fixtureDb = fixture();
const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
async function page(width = 375) {
  const context = await browser.newContext({
    viewport: { width, height: 812 },
    timezoneId: "Asia/Tokyo",
  });
  const p = await context.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(e.message));
  return p;
}
async function check(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.SCREEN_DIR)
    await p.screenshot({ path: process.env.SCREEN_DIR + "/" + name + ".png", fullPage: true });
}
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const field = (p: Page, name: string) => p.locator('input[name="' + name + '"]');
async function fill(p: Page, phone: string) {
  await field(p, "firstName").fill("Анна");
  await field(p, "lastName").fill("Примерова");
  await field(p, "phone").fill(phone);
  await field(p, "code").fill("0000");
}
async function fillLogin(p: Page, phone: string) {
  await field(p, "phone").fill(phone);
  await field(p, "code").fill("0000");
  await button(p, "Войти").click();
}
try {
  const { url } = await fixtureDb.start();
  const admin = await page();
  await admin.goto(url);
  await check(admin, "home");
  await admin.getByText("Создать календарь").click();
  await fill(admin, "+70000000001");
  await check(admin, "registration");
  await button(admin, "Зарегистрироваться").click();
  await button(admin, "Ко всем дням").click();
  await button(admin, "Сохранить расписание").click();
  const link = admin.getByRole("link", { name: "Открыть календарь" });
  const calendar = (await link.getAttribute("href"))!;
  await check(admin, "schedule");
  await button(admin, "Скопировать").click();
  await admin.getByText("Ссылка скопирована").waitFor();
  // A background refresh must not discard edits or let an outdated week overwrite the newer week.
  const editor = await admin.context().newPage();
  editor.setDefaultTimeout(7000);
  await editor.goto(url + "/admin");
  await button(editor, "08:00").click();
  await editor.route("**/api/admin", (route) => route.abort());
  await editor.evaluate(() => window.dispatchEvent(new Event("focus")));
  await editor.getByText(/Не удалось обновить расписание/).waitFor();
  assert.equal(await button(editor, "08:00").getAttribute("aria-pressed"), "true");
  await editor.unroute("**/api/admin");
  await button(admin, "07:00").click();
  await button(admin, "Сохранить расписание").click();
  await admin.getByText("Расписание сохранено").waitFor();
  await editor.evaluate(() => window.dispatchEvent(new Event("focus")));
  await editor.getByText(/Расписание изменилось/).waitFor();
  assert.ok(await button(editor, "Сохранить расписание").isDisabled());
  assert.equal(await button(editor, "08:00").getAttribute("aria-pressed"), "true");
  await button(editor, "Загрузить актуальную версию").click();
  await editor.locator('.hours button[aria-pressed="true"]').filter({ hasText: "07:00" }).waitFor();
  assert.equal(await button(editor, "08:00").getAttribute("aria-pressed"), "false");
  await editor.close();

  const client = await page();
  const rival = await page(1280);
  for (const p of [client, rival]) {
    await p.goto(calendar);
    await p.locator(".dates button").nth(2).click();
    await p.locator("button.slot:enabled").first().click();
    await fill(p, p === client ? "+70000000002" : "+70000000003");
    await check(p, p === client ? "calendar" : "desktop");
  }
  const submit = (p: Page) => button(p, "Подтвердить запись").click();
  await field(client, "code").fill("1234");
  await submit(client);
  await client.getByText(/Неверный код/).waitFor();
  await field(client, "code").fill("0000");
  await submit(rival);
  await rival.getByText("Вы записаны!").waitFor();
  await submit(client);
  await client
    .getByText(/Последнее место/)
    .first()
    .waitFor();
  await check(client, "conflict");
  await client.locator("button.slot:enabled").first().click();
  assert.equal(await field(client, "phone").inputValue(), "+70000000002");
  await submit(client);
  await client.getByRole("link", { name: "Мои записи" }).click();
  await button(client, "Выйти").click();
  await field(client, "phone").fill("8 (000) 000-00-02");
  await field(client, "code").fill("0000");
  await button(client, "Войти").click();
  await client.getByRole("button", { name: /^Отменить запись/ }).click();
  await check(client, "client");
  await button(client, "Да, отменить").click();
  await client
    .getByText(/Отменена/i)
    .first()
    .waitFor();
  await client.goto(calendar);
  await client.locator("button.slot:enabled").first().click();
  assert.equal(await field(client, "firstName").inputValue(), "Анна");
  // Logout in a second tab must clear even edited account data in the form.
  await field(client, "firstName").fill("Черновик");
  const tab = await client.context().newPage();
  await tab.goto(url + "/client");
  await button(tab, "Выйти").click();
  await field(tab, "phone").waitFor();
  await client.bringToFront();
  await client.evaluate(() => window.dispatchEvent(new Event("focus")));
  await client.waitForFunction(
    () => document.querySelector<HTMLInputElement>("input[name=firstName]")?.value === "",
  );

  const second = await page();
  await second.goto(url + "/admin");
  await fill(second, "+70000000004");
  await field(second, "business").fill("Студия");
  await button(second, "Зарегистрироваться").click();
  await button(second, "Групповой").click();
  await field(second, "capacity").fill("2");
  await button(second, "Сохранить расписание").click();
  const group = (await second.getByRole("link", { name: "Открыть календарь" }).getAttribute("href"))!;
  assert.notEqual(group, calendar);
  await client.goto(group);
  await client.locator(".dates button").nth(2).click();
  await client.locator("button.slot:enabled").first().click();
  await fill(client, "+70000000002");
  await submit(client);
  await client.getByText("Вы записаны!").waitFor();
  await client.getByRole("link", { name: "Мои записи" }).click();
  await client.getByText("Студия", { exact: true }).waitFor();
  await client.getByText("Отменена", { exact: true }).waitFor();
  await check(client, "history");
  await rival.goto(group);
  await rival.locator(".dates button").nth(2).click();
  await rival.getByText("Свободно 1 из 2").waitFor();
  await check(rival, "group");
  await rival.goto(url);
  await check(rival, "home-wide");
  // Initially only the second day is available. An earlier cancellation must not change the selection.
  const refresh = await page();
  let remaining = 0;
  let secondRemaining = 1;
  await refresh.route("**/api/calendar/*", (route) =>
    route.fulfill({
      json: {
        title: "Тест",
        mode: "individual",
        capacity: 1,
        slots: [
          { start: "2032-01-05T07:00:00.000Z", remaining },
          { start: "2032-01-06T07:00:00.000Z", remaining: secondRemaining },
        ],
      },
    }),
  );
  await refresh.goto(calendar);
  await refresh.locator("button.slot:enabled").click();
  await refresh.locator(".booking-form h2:focus").waitFor();
  const selection = await refresh.locator(".booking-form .date").textContent();
  remaining = 1;
  await button(refresh, "Обновить календарь").click();
  await refresh.locator(".dates button:first-child:enabled").waitFor();
  assert.equal(await refresh.locator(".booking-form .date").textContent(), selection);

  remaining = 0;
  secondRemaining = 0;
  await button(refresh, "Обновить календарь").click();
  await refresh.getByText(/Свободных мест пока нет/).waitFor();
  assert.ok(await button(refresh, "Подтвердить запись").isDisabled());

  // Drop only the response after the server has committed the booking.
  await admin.goto(group);
  await admin.locator("button.slot:enabled").first().click();
  await fill(admin, "+70000000001");
  await admin.route("**/api/book", async (route) => {
    const result = await route.fetch();
    assert.equal(result.status(), 200);
    await route.abort();
  });
  await submit(admin);
  await admin.getByText(/Возможно, запись уже создана/).waitFor();
  // A lost response can also mean a lost Set-Cookie. Verify recovery by phone.
  await admin.context().clearCookies({ name: "ipanema_client" });
  await admin.goto(url + "/client");
  await field(admin, "phone").fill("+70000000001");
  await field(admin, "code").fill("0000");
  await button(admin, "Войти").click();
  await admin.getByText("Студия", { exact: true }).waitFor();
  await button(admin, "Выйти").click();
  await field(admin, "phone").waitFor();
  await admin.goto(url + "/admin");
  await admin.getByRole("link", { name: "Открыть календарь" }).waitFor();
  // Switch accounts with an offline profile refresh while both calendars are at version 1.
  const staleEditor = await page();
  await staleEditor.goto(url + "/admin");
  await fill(staleEditor, "+70000000005");
  await button(staleEditor, "Зарегистрироваться").click();
  await button(staleEditor, "Сохранить расписание").click();
  const freshLink = (await staleEditor
    .getByRole("link", { name: "Открыть календарь" })
    .getAttribute("href"))!;
  await button(staleEditor, "08:00").click();
  await staleEditor.route("**/api/admin", (route) => route.abort());
  const switched = await staleEditor.context().newPage();
  switched.setDefaultTimeout(7000);
  await switched.goto(url + "/admin");
  await button(switched, "Выйти").click();
  await field(switched, "phone").waitFor();
  await fillLogin(switched, "+70000000004");
  await switched.getByRole("link", { name: "Открыть календарь" }).waitFor();
  await staleEditor.bringToFront();
  await staleEditor.evaluate(() => window.dispatchEvent(new Event("focus")));
  await staleEditor.getByText(/Не удалось обновить расписание/).waitFor();
  const saveResponse = staleEditor.waitForResponse("**/api/schedule");
  await button(staleEditor, "Сохранить расписание").click();
  assert.equal((await saveResponse).status(), 409);
  await staleEditor.getByText(/Аккаунт изменился/).waitFor();
  await staleEditor.unroute("**/api/admin");
  await button(staleEditor, "Загрузить актуальную версию").click();
  await staleEditor.getByRole("heading", { name: "Студия", exact: true }).waitFor();
  assert.equal(await button(staleEditor, "08:00").getAttribute("aria-pressed"), "false");

  // A background refresh must not silently change the terms of the selected slot.
  const pending = await page();
  await pending.goto(freshLink);
  await pending.locator("button.slot:enabled").first().click();
  await fill(pending, "+70000000006");
  const owner = await page();
  await owner.goto(url + "/admin?login=1");
  await fillLogin(owner, "+70000000005");
  await button(owner, "Групповой").click();
  await button(owner, "Сохранить расписание").click();
  await owner.getByText("Расписание сохранено").waitFor();
  await button(pending, "Обновить календарь").click();
  await pending.getByText(/Формат занятия изменился/).waitFor();
  assert.ok(await button(pending, "Подтвердить запись").isDisabled());
  await pending.locator("button.slot:enabled").first().click();
  assert.equal(await field(pending, "phone").inputValue(), "+70000000006");
  await pending.locator(".booking-form .date").filter({ hasText: "Групповая запись" }).waitFor();
  await submit(pending);
  await pending.getByText("Вы записаны!").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Chrome: registration, schedule, last seat conflict, login, cancellation, prefill and width OK",
  );
} finally {
  await browser.close();
  await fixtureDb.close();
}
