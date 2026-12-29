export type Role = "admin" | "client";
export type Person = { firstName: string; lastName: string; phone: string };
export type Schedule = {
  hours: number[][]; // Mon..Sun, each array holds Moscow start hours 0..23
  mode: "individual" | "group";
  capacity: number;
};
export type ScheduleUpdate = Schedule & { expectedAdminId: number; scheduleVersion: number };
export type Admin = Person & {
  id: number;
  business: string;
  scheduleVersion: number;
  slug: string | null;
  schedule: Schedule | null;
};
export type CalendarData = {
  title: string;
  mode: Schedule["mode"];
  capacity: number;
  slots: { start: string; remaining: number }[]; // UTC ISO including full slots
};
export type Booking = { id: number; title: string; slug: string; start: string; cancelled: boolean };
export type ApiError = { error: string; field?: string };
// GET /api/admin -> Admin, GET /api/client -> Person, 401 if absent
// POST /api/register {firstName,lastName,phone,business?,code} -> Admin
// POST /api/login {role,phone,code} -> Admin | Person
// POST /api/logout {role} -> {ok:true}
// POST /api/schedule ScheduleUpdate -> Admin
// GET /api/calendar/:slug -> CalendarData
// POST /api/book {slug,start,expectedMode,firstName,lastName,phone,code} -> Booking (409 conflict)
// GET /api/bookings -> Booking[]
// POST /api/cancel {id} -> {ok:true}
// JSON, errors {error:"Сообщение",field?}, all start strings ISO .000Z
