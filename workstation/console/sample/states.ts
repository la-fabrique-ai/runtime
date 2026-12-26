// The sample states a capture can name: what shared.json can fix before the app starts, without a click.
// Each value is merged into shared.json by install-sample.ts.
export const STATES: Record<string, Record<string, unknown>> = {
  // The Issues page: the sample tickets listed (the page the console falls back to).
  issues: { "console.start": "" },
  // The new console (its layout, « À vous »): a page of its own, reachable with no click. A ticket's page still needs one.
  next: { layout: "console-next", "console.start": "" },
  // The start the real console opens on: Pilot's page, waiting for a Pilot terminal the test console does not have.
  start: { "console.start": "pilot" },
};
