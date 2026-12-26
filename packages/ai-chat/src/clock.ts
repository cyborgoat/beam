export function localClock(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = -now.getTimezoneOffset();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    date: [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-"),
    time: [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(":"),
    weekday: now.toLocaleDateString("en-US", { weekday: "long" }),
    timeZone: zone,
    utcOffset: (offset < 0 ? "-" : "+") + pad(Math.floor(Math.abs(offset) / 60)) + ":" + pad(Math.abs(offset) % 60),
  };
}

export const clockTool = {
  type: "function",
  function: {
    name: "get_current_time",
    description: "Check the user's exact local date, time and zone. Use before scheduling relative reminders.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
};
