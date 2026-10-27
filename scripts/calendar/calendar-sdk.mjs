let loaded;
// Load only Calendar and its OAuth support, rather than every Google API.
export function loadCalendarSdk() {
  loaded ||= import("googleapis/build/src/apis/calendar/index.js").then(sdk => ({ auth: sdk.auth, calendar: sdk.calendar }));
  return loaded;
}
