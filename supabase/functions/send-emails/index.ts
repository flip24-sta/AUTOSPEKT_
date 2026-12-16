// Drains public.email_queue via Resend. Called every minute by pg_cron (job "autospekt-email-dispatch").
// Secrets: RESEND_API_KEY, MAIL_FROM (e.g. "AUTOSPEKT <noreply@yourdomain.sk>").
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const envResendKey = Deno.env.get("RESEND_API_KEY") ?? "";
const envMailFrom = Deno.env.get("MAIL_FROM") ?? "";
const h = { apikey: service, authorization: `Bearer ${service}`, "content-type": "application/json" };

const rest = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
const patch = (table: string, filter: string, body: unknown) =>
  rest(`${table}?${filter}`, { method: "PATCH", headers: { prefer: "return=minimal" }, body: JSON.stringify(body) });

async function emailOf(userId: string): Promise<string | null> {
  const r = await fetch(`${url}/auth/v1/admin/users/${userId}`, { headers: h });
  if (!r.ok) return null;
  return (await r.json()).email ?? null;
}

// MAIL_FROM can also be set without a secret: update public.app_settings set value = 'AUTOSPEKT <noreply@domena.sk>' where key = 'mail_from';
async function settingMailFrom(): Promise<string> {
  try { const rows = await rest("app_settings?key=eq.mail_from&select=value"); return rows?.[0]?.value ?? ""; } catch { return ""; }
}

// RESEND_API_KEY secret, or the Vault secret "resend_api_key" via public.get_resend_key()
async function vaultResendKey(): Promise<string> {
  try { return (await rest("rpc/get_resend_key", { method: "POST", body: "{}" })) ?? ""; } catch { return ""; }
}

Deno.serve(async () => {
  const resendKey = envResendKey || await vaultResendKey();
  const mailFrom = envMailFrom || await settingMailFrom();
  if (!resendKey || !mailFrom) {
    return Response.json({ configured: false, has_key: Boolean(resendKey), has_sender: Boolean(mailFrom), note: "Needs RESEND_API_KEY secret and a sender (MAIL_FROM secret or app_settings.mail_from); queued e-mails wait up to 3 days." });
  }
  const batch: any[] = await rest("rpc/claim_email_batch", { method: "POST", body: JSON.stringify({ p_limit: 25 }) });
  let sent = 0, failed = 0;
  for (const m of batch) {
    try {
      const to = m.to_email || (m.to_user ? await emailOf(m.to_user) : null);
      if (!to) throw new Error("recipient has no e-mail");
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json", "idempotency-key": `autospekt-${m.id}` },
        body: JSON.stringify({ from: mailFrom, to: [to], subject: m.subject, text: m.body }),
      });
      if (!r.ok) throw new Error(`resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
      await patch("email_queue", `id=eq.${m.id}`, { status: "sent", sent_at: new Date().toISOString(), last_error: null });
      if (m.message_id) await patch("messages", `id=eq.${m.message_id}`, { email_status: "sent" });
      sent++;
    } catch (e) {
      const final = m.attempts >= 5;
      await patch("email_queue", `id=eq.${m.id}`, { status: final ? "failed" : "pending", last_error: String(e).slice(0, 500) });
      if (final && m.message_id) await patch("messages", `id=eq.${m.message_id}`, { email_status: "failed" });
      failed++;
    }
  }
  return Response.json({ configured: true, claimed: batch.length, sent, failed });
});
