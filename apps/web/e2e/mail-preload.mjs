// Test-process-only transport interception; production mail code is unchanged.
if (!process.env.PHASE5_TEST_SERVER || !process.env.PHASE7_MAIL_CAPTURE)
  throw new Error("Disposable browser fixture required");
const original = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input) === "https://api.resend.com/emails"
    ? original(process.env.PHASE7_MAIL_CAPTURE, {
        ...init,
        headers: { "Content-Type": "application/json" },
      })
    : original(input, init);
