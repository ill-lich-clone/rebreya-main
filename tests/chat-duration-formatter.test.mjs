import test from "node:test";
import assert from "node:assert/strict";
import { installChatDurationFormatter } from "../scripts/integrations/chat-duration-formatter.js";

test("chat timestamps reuse their native duration formatter per locale", () => {
  const creations = [];
  class DurationFormatter {
    constructor(locale, options) {
      this.locale = locale;
      creations.push([locale, options]);
    }
  }
  class Calendar {
    static formatDuration(_calendar, components, { formatter, style }) {
      return [this, components, formatter, style];
    }
  }
  let locale = "ru";
  const options = { maxTerms: 2, style: "narrow" };
  const install = { CalendarData: Calendar, DurationFormatter, getLocale: () => locale };
  assert.equal(installChatDurationFormatter(install), true);
  assert.equal(installChatDurationFormatter(install), false);
  const first = Calendar.formatDuration({}, { minute: 1 }, options);
  const second = Calendar.formatDuration({}, { minute: 2 }, options);
  assert.equal(first[0], Calendar);
  assert.deepEqual(first[1], { minute: 1 });
  assert.equal(first[2], second[2]);
  assert.equal(first[3], "narrow");
  const authored = {};
  assert.equal(Calendar.formatDuration({}, {}, { ...options, formatter: authored })[2], authored);
  assert.equal(Calendar.formatDuration({}, {}, { maxTerms: 2, style: "long" })[2], undefined);
  locale = "en";
  assert.equal(Calendar.formatDuration({}, {}, options)[2].locale, "en");
  assert.deepEqual(creations, [["ru", { style: "narrow" }], ["en", { style: "narrow" }]]);
});
