export function recipientForEmail(customerId: string | null, accountEmail: string | null | undefined, guestEmail: string | null | undefined) {
  return customerId ? accountEmail || null : guestEmail || null;
}

export function emailContent(template: string, data: Record<string, unknown>, timezone = "America/New_York") {
  const date = (value: unknown) => {
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return "Not yet scheduled";
    try { return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value)); }
    catch { return new Date(value).toISOString(); }
  };
  const stage = String(data.stage || "requested").replaceAll("_", " ");
  if (template === "appointment-confirmation") return {
    subject: "Your Car Care Ally appointment request",
    text: `Your appointment request for ${data.vehicle || "your vehicle"} (${data.service || "service"}) has been received.\nPreferred appointment: ${date(data.scheduled_for)} (${timezone}).\nYour specialist will confirm availability.`,
  };
  if (template === "stage-change") return {
    subject: `Car Care Ally: ${stage}`,
    text: `${data.vehicle || "Your vehicle"}: ${stage}.\n${data.eta ? `Expected completion: ${date(data.eta)} (${timezone}).\n` : ""}${data.stage_note || ""}`,
  };
  const amount = `${Number(data.total || 0).toFixed(2)} ${data.currency || "USD"}`;
  if (template === "payment-receipt") return {
    subject: "Your Car Care Ally payment record",
    text: `Payment recorded: ${amount}.\nChannel: ${data.payment_channel || "Not specified"}.\nDate paid: ${data.payment_date || "Not specified"}.\nInvoice: ${data.invoice_id}.\nPayment was made directly to your specialist, not collected by Car Care Ally.`,
  };
  return { subject: "Your Car Care Ally invoice is ready", text: `Your invoice of ${amount} is ready for review.\nInvoice: ${data.invoice_id}.\nSign in to review, approve or dispute it. Payments are made directly to your specialist.` };
}