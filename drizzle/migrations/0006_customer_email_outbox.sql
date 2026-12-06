CREATE TABLE public.customer_email_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE, invoice_id uuid REFERENCES public.invoices(id) ON DELETE CASCADE, shop_id uuid, customer_id uuid, guest_email text, template_name text NOT NULL, template_data jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','unconfigured','sent','failed','delivered','bounced','complained')), attempts integer NOT NULL DEFAULT 0, provider_message_id text UNIQUE, error_message text, next_attempt_at timestamptz NOT NULL DEFAULT now(), locked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.customer_email_outbox TO authenticated;
GRANT ALL ON public.customer_email_outbox TO service_role;
ALTER TABLE public.customer_email_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Support reads customer email queue" ON public.customer_email_outbox FOR SELECT TO authenticated USING (public.is_super_admin(auth.uid()));
CREATE INDEX customer_email_pending_idx ON public.customer_email_outbox(status,next_attempt_at);
CREATE TABLE public.email_send_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), message_id text NOT NULL, template_name text NOT NULL, recipient_email text, status text NOT NULL, error_message text, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.email_send_log TO authenticated;
GRANT ALL ON public.email_send_log TO service_role;
ALTER TABLE public.email_send_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Support reads email statuses" ON public.email_send_log FOR SELECT TO authenticated USING (public.is_super_admin(auth.uid()));
CREATE INDEX email_send_log_message_idx ON public.email_send_log(message_id,created_at DESC);
CREATE TABLE public.email_delivery_events (id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
GRANT ALL ON public.email_delivery_events TO service_role;
ALTER TABLE public.email_delivery_events ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.queue_customer_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.appointments; template text; payload jsonb;
BEGIN
 IF TG_TABLE_NAME='appointments' THEN
  a:=NEW;
  IF TG_OP='INSERT' THEN template:='appointment-confirmation';
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.eta IS DISTINCT FROM OLD.eta THEN template:='stage-change';
  ELSE RETURN NEW; END IF;
  payload:=jsonb_build_object('vehicle',a.vehicle_summary,'service',a.service_type,'stage',a.status,'scheduled_for',a.scheduled_for,'eta',a.eta,'stage_note',a.stage_note);
 ELSE
  IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('sent','paid') THEN RETURN NEW; END IF;
  SELECT * INTO a FROM public.appointments WHERE id=NEW.appointment_id;
  IF a.id IS NULL THEN RETURN NEW; END IF;
  template:=CASE WHEN NEW.status='paid' THEN 'payment-receipt' ELSE 'invoice-ready' END;
  payload:=jsonb_build_object('total',NEW.total,'currency',NEW.currency,'invoice_id',NEW.id,'payment_channel',NEW.payment_channel,'payment_date',NEW.payment_date);
 END IF;
 INSERT INTO public.customer_email_outbox(appointment_id,invoice_id,shop_id,customer_id,guest_email,template_name,template_data)
 VALUES(a.id,CASE WHEN TG_TABLE_NAME='invoices' THEN (to_jsonb(NEW)->>'id')::uuid ELSE NULL END,a.shop_id,a.customer_id,a.guest_email,template,payload);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_customer_email() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER appointments_customer_email AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.queue_customer_email();
CREATE TRIGGER invoices_customer_email AFTER INSERT OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.queue_customer_email();
CREATE OR REPLACE FUNCTION public.claim_customer_emails(_appointment uuid DEFAULT NULL) RETURNS SETOF public.customer_email_outbox LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 UPDATE public.customer_email_outbox SET status='processing',locked_at=now(),attempts=attempts+1,updated_at=now()
 WHERE id IN (SELECT id FROM public.customer_email_outbox WHERE ((_appointment IS NULL OR appointment_id=_appointment)) AND (status='pending' OR (status='processing' AND locked_at<now()-interval '5 minutes')) AND next_attempt_at<=now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 25) RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_emails(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_emails(uuid) TO service_role;