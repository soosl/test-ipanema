import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { fixture } from "../tests/fixture";

const fixtureDb = fixture();
const browser = await chromium.launch({channel:"chrome"});
const errors: string[] = [];
async function page(width = 375) {
  const context = await browser.newContext({viewport:{width,height:812},timezoneId:"Asia/Tokyo"});
  const p = await context.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", e => errors.push(e.message));
  return p;
}
async function check(p:Page,name:string) {
  await p.evaluate(() => document.fonts.ready);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.SCREEN_DIR) await p.screenshot({path:process.env.SCREEN_DIR+"/"+name+".png", fullPage:true});
}
const button = (p:Page,name:string) => p.getByRole("button",{name,exact:true});
const field = (p:Page,name:string) => p.locator('input[name="'+name+'"]');
async function fill(p:Page,phone:string) {
  await field(p,"firstName").fill("Анна");
  await field(p,"lastName").fill("Примерова");
  await field(p,"phone").fill(phone);
  await field(p,"code").fill("0000");
}
try {
  const {url} = await fixtureDb.start();
  const admin = await page();
  await admin.goto(url);
  await check(admin,"home");
  await admin.getByText("Создать календарь").click();
  await fill(admin,"+70000000001");
  await check(admin,"registration");
  await button(admin,"Зарегистрироваться").click();
  await button(admin,"Ко всем дням").click();
  await button(admin,"Сохранить расписание").click();
  const link = admin.getByRole("link",{name:"Открыть календарь"});
  const calendar = (await link.getAttribute("href"))!;
  await check(admin,"schedule");
  await button(admin,"Скопировать").click();
  await admin.getByText("Ссылка скопирована").waitFor();
  const client = await page();
  const rival = await page(1280);
  for (const p of [client,rival]) {
    await p.goto(calendar);
    await p.locator(".dates button").nth(2).click();
    await p.locator("button.slot:enabled").first().click();
    await fill(p,p===client?"+70000000002":"+70000000003");
    await check(p,p===client?"calendar":"desktop");
  }
  const submit = (p:Page) => button(p,"Подтвердить запись").click();
  await field(client,"code").fill("1234");
  await submit(client);
  await client.getByText(/Неверный код/).waitFor();
  await field(client,"code").fill("0000");
  await submit(rival);
  await rival.getByText("Вы записаны!").waitFor();
  await submit(client);
  await client.getByText(/Последнее место/).first().waitFor();
  await check(client,"conflict");
  await client.locator("button.slot:enabled").first().click();
  assert.equal(await field(client,"phone").inputValue(),"+70000000002");
  await submit(client);
  await client.getByRole("link",{name:"Мои записи"}).click();
  await button(client,"Выйти").click();
  await field(client,"phone").fill("8 (000) 000-00-02");
  await field(client,"code").fill("0000");
  await button(client,"Войти").click();
  await button(client,"Отменить").click();
  await check(client,"client");
  await button(client,"Да, отменить").click();
  await client.getByText(/Отменена/i).first().waitFor();
  await client.goto(calendar);
  await client.locator("button.slot:enabled").first().click();
  assert.equal(await field(client,"firstName").inputValue(),"Анна");
  // Logout in a second tab must clear even edited account data in the form.
  await field(client,"firstName").fill("Черновик");
  const tab = await client.context().newPage();
  await tab.goto(url+"/client");
  await button(tab,"Выйти").click();
  await field(tab,"phone").waitFor();
  await client.bringToFront();
  await client.evaluate(() => window.dispatchEvent(new Event("focus")));
  await client.waitForFunction(() => document.querySelector<HTMLInputElement>("input[name=firstName]")?.value==="");

  const second = await page();
  await second.goto(url+"/admin");
  await fill(second,"+70000000004");
  await field(second,"business").fill("Студия");
  await button(second,"Зарегистрироваться").click();
  await button(second,"Групповой").click();
  await field(second,"capacity").fill("2");
  await button(second,"Сохранить расписание").click();
  const group = (await second.getByRole("link",{name:"Открыть календарь"}).getAttribute("href"))!;
  assert.notEqual(group,calendar);
  await client.goto(group);
  await client.locator(".dates button").nth(2).click();
  await client.locator("button.slot:enabled").first().click();
  await fill(client,"+70000000002");
  await submit(client);
  await client.getByText("Вы записаны!").waitFor();
  await client.getByRole("link",{name:"Мои записи"}).click();
  await client.getByText("Студия",{exact:true}).waitFor();
  await client.getByText("Отменена",{exact:true}).waitFor();
  await check(client,"history");
  await rival.goto(group);
  await rival.locator(".dates button").nth(2).click();
  await rival.getByText("Свободно 1 из 2").waitFor();
  await check(rival,"group");
  await rival.goto(url);
  await check(rival,"home-wide");
  assert.deepEqual(errors,[]);
  console.log("Chrome: registration, schedule, last seat conflict, login, cancellation, prefill and width OK");
} finally {
  await browser.close();
  await fixtureDb.close();
}
