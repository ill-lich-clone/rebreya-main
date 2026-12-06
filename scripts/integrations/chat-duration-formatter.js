const PATCHED = Symbol.for("rebreya-main.chat-duration-formatter");

export function installChatDurationFormatter({
  CalendarData = globalThis.foundry?.data?.CalendarData,
  DurationFormatter = globalThis.Intl?.DurationFormat,
  getLocale = () => globalThis.game?.i18n?.lang
} = {}) {
  const original = CalendarData?.formatDuration;
  if (typeof original !== "function" || original[PATCHED] || typeof DurationFormatter !== "function") return false;

  let locale;
  let formatter;
  function formatChatDuration(calendar, components, options) {
    // This is the exact native timeSince() format. Other calendar callers keep their own options.
    if (options?.style !== "narrow" || options.maxTerms !== 2 || Object.keys(options).length !== 2) {
      return original.call(this, calendar, components, options);
    }
    const currentLocale = getLocale();
    if (!formatter || currentLocale !== locale) {
      formatter = new DurationFormatter(currentLocale, { style: "narrow" });
      locale = currentLocale;
    }
    return original.call(this, calendar, components, { ...options, formatter });
  }
  Object.defineProperty(formatChatDuration, PATCHED, { value: true });
  CalendarData.formatDuration = formatChatDuration;
  return true;
}
