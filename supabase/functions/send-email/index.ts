import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@4.6.6";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { emailContent, recipientForEmail } from "../_shared/customer-email.ts";

const schema = z.object({ appointment_id: z.string().uuid().optional(), retry_unconfigured: z.boolean().optional(), event_id: z.string().uuid().optional(), callback_token: z.string().uuid().optional() }).strict();
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return respond({ error: "Server configuration unavailable" }, 503);
    const sb = createClient(url, key);
    const input = schema.safeParse(await req.json());
    if (!input.success) return respond({ error: "Invalid email event request" }, 400);
    const cron = authenticateCronRequest(req) === null;
    const callback = !!input.data.event_id && !!input.data.callback_token;
    if (callback) {
      if (input.data.appointment_id || input.data.retry_unconfigured) return respond({ error: "Invalid callback scope" }, 400);
      const { data: event } = await sb.from("customer_email_outbox").select("id").eq("id", input.data.event_id).eq("callback_token", input.data.callback_token).maybeSingle();
      if (!event) return respond({ error: "Invalid callback credential" }, 401);
    }
    let admin = false;
    if (!cron && !callback) {
      const token = req.headers.get("Authorization")?.replace(/^Bearer /i, "");
      if (!token) return respond({ error: "Unauthorized" }, 401);
      const { data: auth, error } = await sb.auth.getUser(token);
      if (error || !auth.user) return respond({ error: "Unauthorized" }, 401);
      const { data: role } = await sb.from("user_roles").select("id").eq("user_id", auth.user.id).eq("role", "super_admin").maybeSingle();
      admin = !!role;
      if (!admin) {
        if (!input.data.appointment_id) return respond({ error: "Appointment required" }, 400);
        const { data: appt } = await sb.from("appointments").select("customer_id,shop_id").eq("id", input.data.appointment_id).maybeSingle();
        if (!appt) return respond({ error: "Not allowed" }, 403);
        const { data: shop } = appt.shop_id ? await sb.from("shops").select("owner_id").eq("id", appt.shop_id).maybeSingle() : { data: null };
        const { data: team } = appt.shop_id ? await sb.from("team_members").select("id").eq("shop_id", appt.shop_id).eq("user_id", auth.user.id).eq("status", "active").limit(1) : { data: null };
        if (appt.customer_id !== auth.user.id && shop?.owner_id !== auth.user.id && !team?.length) return respond({ error: "Not allowed" }, 403);
      }
    }
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (input.data.retry_unconfigured) {
      if (!admin) return respond({ error: "Support admin required" }, 403);
      if (apiKey) await sb.from("customer_email_outbox").update({ status: "pending", next_attempt_at: new Date().toISOString() }).eq("status", "unconfigured");
    }
    const { data: events, error: claimError } = callback
      ? await sb.rpc("claim_customer_email_event", { _event: input.data.event_id })
      : await sb.rpc("claim_customer_emails", { _appointment: input.data.appointment_id || null });
    if (claimError) throw claimError;
    let sent = 0;
    for (const event of events || []) {
      let recipient: string | null = null;
      let status = "failed";
      let failure: string | null = null;
      let providerId: string | null = null;
      try {
        let accountEmail: string | null = null;
        if (event.customer_id) {
          const { data: profile } = await sb.from("profiles").select("email").eq("id", event.customer_id).maybeSingle();
          accountEmail = profile?.email || (await sb.auth.admin.getUserById(event.customer_id)).data.user?.email || null;
        }
        recipient = recipientForEmail(event.customer_id, accountEmail, event.guest_email);
        if (!recipient) { failure = "Recipient email unavailable"; }
        else if (!apiKey) { status = "unconfigured"; failure = "Resend sending credentials are not configured"; }
        else {
          const { data: shop } = event.shop_id ? await sb.from("shops").select("timezone").eq("id", event.shop_id).maybeSingle() : { data: null };
          const content = emailContent(event.template_name, event.template_data, shop?.timezone);
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": event.id },
            body: JSON.stringify({ from: Deno.env.get("RESEND_FROM_EMAIL") || "Car Care Ally <notifications@carcareally.com>", to: [recipient], ...content, text: `${content.text}\n\nhttps://carcareally.com/${event.template_name.startsWith("invoice") || event.template_name === "payment-receipt" ? "invoices" : "appointments"}` }),
          });
          if (!response.ok) throw new Error(`Resend [${response.status}]: ${(await response.text()).slice(0, 1000)}`);
          const result = await response.json();
          if (!result.id) throw new Error("Resend did not return a message ID");
          providerId = result.id; status = "sent"; sent++;
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : "Sending failed";
        status = event.attempts < 3 ? "pending" : "failed";
      }
      const { error: updateError } = await sb.from("customer_email_outbox").update({ status, error_message: failure, provider_message_id: providerId, locked_at: null, updated_at: new Date().toISOString(), next_attempt_at: new Date(Date.now() + event.attempts * 60_000).toISOString() }).eq("id", event.id);
      if (updateError) throw updateError;
      const { error: logError } = await sb.from("email_send_log").insert({ message_id: event.id, template_name: event.template_name, recipient_email: recipient, status: status === "pending" ? "failed" : status, error_message: failure, metadata: { attempt: event.attempts, provider_message_id: providerId } });
      if (logError) throw logError;
    }
    return respond({ processed: events?.length || 0, sent, configured: !!apiKey });
  } catch (error) {
    console.error("Customer email processing failed", error instanceof Error ? error.message : "Unknown failure");
    return respond({ error: "Email processing failed; queued events are retained for retry" }, 500);
  }
});
