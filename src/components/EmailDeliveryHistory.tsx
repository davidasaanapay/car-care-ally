import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";

type EmailRow = { message_id: string | null; template_name: string | null; recipient_email: string | null; status: string | null; created_at: string | null; error_message: string | null };
const failures = ["failed", "dlq", "bounced", "complained"];
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export function EmailDeliveryHistory() {
  const [days, setDays] = useState(7);
  const [start, setStart] = useState(localDate(new Date(Date.now() - 7 * 86400000)));
  const [end, setEnd] = useState(localDate(new Date()));
  const [templates, setTemplates] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState("all");
  const [rows, setRows] = useState<EmailRow[]>([]);
  const [stats, setStats] = useState({ total: 0, sent: 0, failed: 0, suppressed: 0 });
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState("created_at");
  const [ascending, setAscending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    supabase.from("latest_email_status").select("template_name").limit(1000).then(({ data }) => setTemplates([...new Set((data || []).flatMap((r) => r.template_name ? [r.template_name] : []))].sort()));
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setBusy(true); setError("");
      const from = days ? new Date(Date.now() - days * 86400000).toISOString() : new Date(`${start}T00:00:00`).toISOString();
      const to = days ? new Date().toISOString() : new Date(`${end}T23:59:59.999`).toISOString();
      const base = (head = false) => {
        let q = supabase.from("latest_email_status").select("*", { count: "exact", head }).gte("created_at", from).lte("created_at", to);
        if (selected.length) q = q.in("template_name", selected);
        if (status === "failed") q = q.in("status", failures);
        else if (status !== "all") q = q.eq("status", status);
        return q;
      };
      const [list, sent, failed, suppressed] = await Promise.all([
        base().order(sort, { ascending }).range(page * 50, page * 50 + 49),
        base(true).in("status", ["sent", "delivered"]), base(true).in("status", failures), base(true).eq("status", "suppressed"),
      ]);
      if (cancelled) return;
      if (list.error || sent.error || failed.error || suppressed.error) setError("Email history could not be loaded. Please retry.");
      else { setRows(list.data || []); setStats({ total: list.count || 0, sent: sent.count || 0, failed: failed.count || 0, suppressed: suppressed.count || 0 }); }
      setBusy(false);
    };
    if (days || (start && end && start <= end)) void load();
    return () => { cancelled = true; };
  }, [days, start, end, selected.join(","), status, page, sort, ascending, refresh]);

  const retry = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("send-email", { body: { retry_unconfigured: true } });
    if (error) toast.error("Queued emails could not be processed.");
    else if (!data?.configured) toast.info("Resend credentials are still not configured. Emails remain queued.");
    else toast.success(`${data.sent} email(s) accepted for sending.`);
    setRefresh((v) => v + 1); setBusy(false);
  };
  const c = "rounded-md border border-input bg-background px-3 py-2 text-sm";
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">Sensitive recipient addresses and error details — support admins only. Sent means accepted by the provider; Delivered requires a verified delivery event.</p>
      <div className="flex flex-wrap gap-2 items-center">
        {[1, 7, 30].map((n) => <Button key={n} size="sm" variant={days === n ? "default" : "outline"} onClick={() => { setDays(n); setPage(0); }}>{n === 1 ? "Last 24h" : `${n} days`}</Button>)}
        <Button size="sm" variant={!days ? "default" : "outline"} onClick={() => { setDays(0); setPage(0); }}>Custom</Button>
        {!days && <><input aria-label="Start date" type="date" value={start} max={end} onChange={(e) => { setStart(e.target.value); setPage(0); }} className={c} /><input aria-label="End date" type="date" value={end} min={start} onChange={(e) => { setEnd(e.target.value); setPage(0); }} className={c} /></>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setRefresh((v) => v + 1)}><RefreshCw className="h-4 w-4 mr-1" />Refresh</Button>
        <Button size="sm" disabled={busy} onClick={retry}>Process queued emails</Button>
      </div>
      <div className="flex flex-wrap gap-4 items-start">
        <label className="text-sm space-y-1"><span className="block">Email type</span><select multiple aria-label="Email type" value={selected} onChange={(e) => { setSelected(Array.from(e.target.selectedOptions).map((o) => o.value).filter(Boolean)); setPage(0); }} className={c}><option value="">All types</option>{templates.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="text-sm space-y-1"><span className="block">Status</span><select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} className={c}>{["all", "sent", "delivered", "failed", "suppressed", "unconfigured"].map((s) => <option key={s} value={s}>{s === "failed" ? "Failed (including bounces)" : s[0].toUpperCase() + s.slice(1)}</option>)}</select></label>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{Object.entries(stats).map(([key, value]) => <div key={key} className="border border-border bg-card rounded-lg p-4"><p className="text-xs uppercase text-muted-foreground">{key}</p><p className="text-2xl font-semibold">{value}</p></div>)}</div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="overflow-x-auto border border-border rounded-lg">
        <table className="w-full text-sm"><thead><tr>{[["template_name", "Template"], ["recipient_email", "Recipient"], ["status", "Status"], ["created_at", "Timestamp"]].map(([field, label]) => <th key={field} className="text-left p-2"><Button variant="ghost" size="sm" onClick={() => { setAscending(sort === field ? !ascending : false); setSort(field); }}>{label}</Button></th>)}<th className="text-left p-3">Error</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.message_id} className="border-t border-border"><td className="p-3">{r.template_name}</td><td className="p-3 break-all">{r.recipient_email || "—"}</td><td className="p-3"><span className={`rounded px-2 py-1 text-xs ${r.status === "sent" || r.status === "delivered" ? "bg-success/10 text-success" : failures.includes(r.status || "") ? "bg-destructive/10 text-destructive" : "bg-secondary text-secondary-foreground"}`}>{r.status}</span></td><td className="p-3 whitespace-nowrap">{r.created_at ? new Date(r.created_at).toLocaleString() : "—"}</td><td className="p-3 max-w-xs break-words">{r.error_message || "—"}</td></tr>)}
          {!rows.length && <tr><td colSpan={5} className="p-5 text-muted-foreground">{busy ? "Loading…" : "No emails in this selection."}</td></tr>}
        </tbody></table>
      </div>
      <div className="flex justify-end items-center gap-3"><span className="text-sm text-muted-foreground">Page {page + 1} of {Math.max(1, Math.ceil(stats.total / 50))}</span><Button size="icon" variant="outline" aria-label="Previous page" disabled={!page || busy} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button><Button size="icon" variant="outline" aria-label="Next page" disabled={(page + 1) * 50 >= stats.total || busy} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button></div>
    </div>
  );
}