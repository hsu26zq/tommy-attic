// All settings come from environment variables, so nothing secret lives in the code.
export const env = {
  port: Number(process.env.PORT ?? 8080),
  // Optional: login alert emails through Resend
  resendKey: process.env.RESEND_API_KEY ?? "",
  alertEmail: process.env.ALERT_EMAIL ?? "",
  alertFrom: process.env.ALERT_FROM ?? "Login alert <onboarding@resend.dev>",
  // Cookies are marked Secure when the site runs on https
  secureCookies: (process.env.PUBLIC_URL ?? "").startsWith("https://"),
};
