// Service invoices are paid directly to specialists, never through the platform.
// The old caller-priced checkout is intentionally retired; subscription activation is separate.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
Deno.serve((req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return Response.json({ error: "Service checkout is not supported. Pay your specialist directly and attach payment proof. Platform subscription billing is not activated." }, { status: 410, headers: corsHeaders });
});
