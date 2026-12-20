// @ts-check
// Build localized Web Push payloads from neutral reminder items.

/** @param {"id"|"en"} lang @param {string} id @param {string} en */
const pick = (lang, id, en) => (lang === "en" ? en : id);

/** @param {number} amount @param {string} currency @param {"id"|"en"} lang */
export function formatAmount(amount, currency, lang) {
  const n = Number(amount) || 0;
  const cur = currency || "IDR";
  try {
    return new Intl.NumberFormat(lang === "en" ? "en-US" : "id-ID", {
      style: "currency", currency: cur, maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return cur + " " + n;
  }
}

/** @param {number} days @param {"id"|"en"} lang */
function duePhrase(days, lang) {
  if (days < 0) {
    const n = -days;
    return pick(lang, "terlambat " + n + " hari", "overdue by " + n + " day" + (n === 1 ? "" : "s"));
  }
  if (days === 0) return pick(lang, "jatuh tempo hari ini", "due today");
  return pick(lang, "jatuh tempo dalam " + days + " hari", "due in " + days + " day" + (days === 1 ? "" : "s"));
}

/** @param {number} days @param {"id"|"en"} lang */
function dayPhrase(days, lang) {
  if (days < 0) {
    const n = -days;
    return pick(lang, n === 1 ? "kemarin" : n + " hari lalu", n === 1 ? "yesterday" : n + " days ago");
  }
  if (days === 0) return pick(lang, "hari ini", "today");
  if (days === 1) return pick(lang, "besok", "tomorrow");
  return pick(lang, "dalam " + days + " hari", "in " + days + " days");
}

/**
 * Build the notification payload {title, body, url, tag} for one reminder item.
 * @param {any} item neutral item from buildReminders()
 * @param {"id"|"en"} lang
 */
export function buildPushPayload(item, lang) {
  const lg = lang === "en" ? "en" : "id";
  const amount = item.amount != null ? formatAmount(item.amount, item.currency, lg) : "";
  const days = Number(item.days_left || 0);
  const title0 = item.title ? String(item.title) : "";
  /** @type {{title: string, body: string, url: string, tag: string}} */
  let out;
  if (item.kind === "bill") {
    let label;
    if (item.subtype === "card") label = pick(lg, "Tagihan kartu kredit", "Credit card bill");
    else if (item.subtype === "loan") label = pick(lg, "Cicilan pinjaman", "Loan installment");
    else label = pick(lg, "Pengingat tagihan", "Bill reminder");
    const head = title0 ? label + ": " + title0 : label;
    const parts = [amount, duePhrase(days, lg)].filter(Boolean);
    out = { title: head, body: parts.join(" · "), url: item.link || "/tagihan", tag: "bd-" + item.id };
  } else if (item.kind === "schedule") {
    const when = dayPhrase(days, lg);
    const time = item.start_time ? (item.end_time ? item.start_time + "–" + item.end_time : item.start_time) : "";
    const parts = [title0, time, when, item.member_name].filter(Boolean);
    out = {
      title: pick(lg, "Agenda mendatang", "Upcoming schedule"),
      body: parts.join(" · "),
      url: item.link || "/jadwal",
      tag: "bd-" + item.id,
    };
  } else if (item.kind === "dca") {
    const parts = [title0, amount, dayPhrase(days, lg)].filter(Boolean);
    out = {
      title: pick(lg, "Rencana DCA", "DCA plan"),
      body: parts.join(" · "),
      url: item.link || "/aset",
      tag: "bd-" + item.id,
    };
  } else if (item.kind === "approval") {
    const head = title0 || pick(lg, "Transaksi", "Transaction");
    const parts = [head, amount, pick(lg, "menunggu persetujuan", "waiting for approval")].filter(Boolean);
    out = {
      title: pick(lg, "Menunggu persetujuan", "Approval pending"),
      body: parts.join(" · "),
      url: item.link || "/persetujuan",
      tag: "bd-" + item.id,
    };
  } else {
    out = { title: title0 || "Bendahara", body: amount, url: item.link || "/pengingat", tag: "bd-" + item.id };
  }
  // Notification tags stay compact; item ids already contain the occurrence date.
  out.tag = out.tag.slice(0, 128);
  return out;
}

/** Payload for POST /api/notifications/test. @param {"id"|"en"} lang */
export function buildTestPushPayload(lang) {
  const lg = lang === "en" ? "en" : "id";
  return {
    title: pick(lg, "Uji coba Bendahara v3", "Bendahara v3 test"),
    body: pick(
      lg,
      "Notifikasi uji coba. Pengingat tagihan, jadwal, dan persetujuan akan muncul di sini.",
      "Test notification. Bill, schedule, and approval reminders will appear here.",
    ),
    url: "/pengingat",
    tag: "bd-test",
  };
}
