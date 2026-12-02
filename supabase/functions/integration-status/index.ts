// Reports which server secrets are set. Never returns values or anything derived from them.
import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const KEYS: Record<string, string[]> = {
  stripe: ["STRIPE_SECRET_KEY"],
  resend: ["RESEND_API_KEY"],
  ai: ["LOVABLE_API_KEY"],
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return Response.json({ error: "unauthorized" }, { status: 401, headers: cors });
  const { data: roles } = await sb.from("user_roles").select("role").eq("user_id", u.user.id).eq("role", "super_admin");
  if (!roles?.length) return Response.json({ error: "forbidden" }, { status: 403, headers: cors });
  const status = Object.fromEntries(Object.entries(KEYS).map(([k, names]) => [k, names.map((n) => ({ name: n, set: !!Deno.env.get(n) }))]));
  return Response.json({ status }, { headers: cors });
});
