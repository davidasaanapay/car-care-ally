// AI Diagnostics edge function — calls Lovable AI Gateway.
// Activated automatically; super admin can also disable via platform_settings.
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@4.6.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return Response.json({ error: "Diagnostics unavailable" }, { status: 503, headers: corsHeaders });
    const sb = createClient(url, serviceKey);
    const token = req.headers.get("Authorization")?.replace(/^Bearer /i, "");
    const { data: auth } = token ? await sb.auth.getUser(token) : { data: { user: null } };
    if (!auth.user) return Response.json({ error: "Sign in for AI assessment; guest booking remains available" }, { status: 401, headers: corsHeaders });
    const { data: flag } = await sb.from("platform_settings").select("value").eq("key", "ai_enabled").maybeSingle();
    if (flag?.value !== true) return Response.json({ error: "AI assessment is coming soon" }, { status: 503, headers: corsHeaders });
    const input = z.object({ vehicle: z.object({ year: z.union([z.number(),z.string()]), make: z.string().max(100), model: z.string().max(100) }), category: z.string().max(100), symptoms: z.array(z.string().max(300)).max(30), errorCode: z.string().max(100).optional(), notes: z.string().max(4000).optional() }).safeParse(await req.json());
    if (!input.success) return Response.json({ error: "Invalid diagnostic details" }, { status: 400, headers: corsHeaders });
    const { vehicle, category, symptoms, errorCode, notes } = input.data;
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) {
      return Response.json({ error: "AI not configured" }, { status: 503, headers: corsHeaders });
    }

    const prompt = `You are a master automotive diagnostic AI. A driver describes:
- Vehicle: ${vehicle?.year} ${vehicle?.make} ${vehicle?.model}
- Category: ${category}
- Symptoms: ${(symptoms ?? []).join(", ")}
- OBD-II code: ${errorCode || "none"}
- Notes: ${notes || "none"}

Return STRICT JSON: { "assessment": "2-3 sentence plain-English diagnosis", "low": <usd integer>, "high": <usd integer>, "action": "1 sentence next step" }. Use realistic US repair pricing.`;

    const r = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${LOVABLE_API_KEY}` },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: "You are an automotive diagnostic AI that always replies with valid JSON only." },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!r.ok) {
      const t = await r.text();
      console.error("AI gateway error", r.status, t);
      return Response.json({ error: "AI gateway error" }, { status: 502, headers: corsHeaders });
    }

    const json = await r.json();
    const text = json.choices?.[0]?.message?.content ?? "{}";
    const cleaned = text.replace(/```json\n?|```/g, "").trim();
    const parsed = JSON.parse(cleaned);
    return Response.json(parsed, { headers: corsHeaders });
  } catch (e: any) {
    console.error(e);
    return Response.json({ error: e.message ?? "unknown" }, { status: 500, headers: corsHeaders });
  }
});
