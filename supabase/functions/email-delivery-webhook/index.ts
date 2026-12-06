import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { Webhook } from "npm:svix@1";
import { z } from "npm:zod@4.6.6";

const schema = z.object({ type: z.string(), created_at: z.string().datetime(), data: z.object({ email_id: z.string().min(1) }) });
const statuses: Record<string, string> = { "email.sent": "sent", "email.delivered": "delivered", "email.bounced": "bounced", "email.complained": "complained", "email.failed": "failed" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !url || !key) return respond({ error: "Delivery tracking is not configured" }, 503);
  const body = await req.text();
  if (body.length > 200_000) return respond({ error: "Payload too large" }, 413);
  const id = req.headers.get("svix-id");
  const timestamp = req.headers.get("svix-timestamp");
  const signature = req.headers.get("svix-signature");
  if (!id || !timestamp || !signature) return respond({ error: "Missing signature" }, 401);
  let verified: unknown;
  try { verified = new Webhook(secret).verify(body, { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature }); }
  catch { return respond({ error: "Invalid signature" }, 401); }
  const parsed = schema.safeParse(verified);
  if (!parsed.success) return respond({ error: "Invalid delivery event" }, 400);
  const status = statuses[parsed.data.type];
  if (!status) return respond({ ignored: true });
  const sb = createClient(url, key);
  const { error } = await sb.rpc("record_customer_email_delivery", { _event_id: id, _provider_id: parsed.data.data.email_id, _status: status, _occurred_at: parsed.data.created_at });
  if (error) return respond({ error: "Delivery status could not be saved; retry required" }, 500);
  return respond({ recorded: true });
});