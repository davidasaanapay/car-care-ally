CREATE INDEX customer_email_appointment_idx ON public.customer_email_outbox(appointment_id);
CREATE INDEX customer_email_invoice_idx ON public.customer_email_outbox(invoice_id);
ALTER POLICY "Support reads customer email queue" ON public.customer_email_outbox USING ((select public.is_super_admin((select auth.uid()))));
ALTER POLICY "Support reads email statuses" ON public.email_send_log USING ((select public.is_super_admin((select auth.uid()))));
ALTER TABLE public.customer_email_outbox ADD COLUMN callback_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE OR REPLACE FUNCTION public.record_customer_email_delivery(_event_id text,_provider_id text,_status text,_occurred_at timestamptz) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e public.customer_email_outbox;
BEGIN
 IF _status NOT IN ('sent','delivered','bounced','complained','failed') THEN RAISE EXCEPTION 'Invalid delivery status'; END IF;
 SELECT * INTO e FROM public.customer_email_outbox WHERE provider_message_id=_provider_id FOR UPDATE;
 IF e.id IS NULL THEN RAISE EXCEPTION 'Email not yet correlated; retry event'; END IF;
 INSERT INTO public.email_delivery_events(id) VALUES(_event_id) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO public.email_send_log(message_id,template_name,recipient_email,status,metadata)
 SELECT e.id::text,e.template_name,(SELECT recipient_email FROM public.email_send_log WHERE message_id=e.id::text ORDER BY created_at DESC LIMIT 1),_status,jsonb_build_object('provider_message_id',_provider_id,'occurred_at',_occurred_at,'event_id',_event_id);
 IF e.status NOT IN ('bounced','complained') AND NOT(e.status='delivered' AND _status='sent') THEN
  UPDATE public.customer_email_outbox SET status=_status,updated_at=now() WHERE id=e.id;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.record_customer_email_delivery(text,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_customer_email_delivery(text,text,text,timestamptz) TO service_role;
CREATE OR REPLACE FUNCTION public.claim_customer_email_event(_event uuid) RETURNS SETOF public.customer_email_outbox LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 UPDATE public.customer_email_outbox SET status='processing',locked_at=now(),attempts=attempts+1,updated_at=now()
 WHERE id IN (SELECT id FROM public.customer_email_outbox WHERE id=_event AND (status='pending' OR (status='processing' AND locked_at<now()-interval '5 minutes')) AND next_attempt_at<=now() FOR UPDATE SKIP LOCKED) RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_email_event(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_email_event(uuid) TO service_role;