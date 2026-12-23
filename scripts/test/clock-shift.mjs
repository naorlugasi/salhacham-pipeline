// Preloaded with --import by scripts/test-future.mjs: moves the wall clock forward SHIFT_DAYS days for every
// test process. 23.12.2026: a fixture dated 20.12 passed for exactly three days, then a 3-day age window in
// listRetailer dropped its files, CI went red and מרלוג's publish was cancelled. Running the suite on a later
// "today" makes a fixture that will rot fail on the day it is written.
// Only "now" moves: new Date(), Date(), Date.now(). Explicit dates (new Date('2026-12-20'), Date.UTC, Date.parse)
// are untouched, so a test that pins its own clock is unaffected.
const days = Number(process.env.SHIFT_DAYS || 0);
if (days) {
  const shift = days * 86400e3;
  const RealDate = globalThis.Date;
  const now = () => RealDate.now() + shift;
  function ShiftedDate(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return args.length === 0 ? new RealDate(now()) : new RealDate(...args);
  }
  ShiftedDate.prototype = RealDate.prototype;
  ShiftedDate.now = now;
  ShiftedDate.parse = RealDate.parse;
  ShiftedDate.UTC = RealDate.UTC;
  Object.setPrototypeOf(ShiftedDate, RealDate);
  globalThis.Date = ShiftedDate;
}
