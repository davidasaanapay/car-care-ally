CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid,_role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT auth.uid() IS NOT NULL AND (_user_id=auth.uid() OR EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='super_admin')) AND EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=_role); $$;
CREATE OR REPLACE FUNCTION public.is_super_admin(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT auth.uid() IS NOT NULL AND (_user_id=auth.uid() OR EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='super_admin')) AND EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role='super_admin'); $$;
DROP POLICY "anyone reads active items" ON public.marketplace_items;
CREATE POLICY "Public reads active items" ON public.marketplace_items FOR SELECT TO anon USING(active);
CREATE POLICY "Accounts read marketplace items" ON public.marketplace_items FOR SELECT TO authenticated USING(active OR (select public.is_super_admin((select auth.uid()))) OR shop_id IN(SELECT id FROM public.shops WHERE owner_id=(select auth.uid())));
DROP POLICY "anyone reads services" ON public.shop_services;
CREATE POLICY "Public reads active services" ON public.shop_services FOR SELECT TO anon USING(active);
CREATE POLICY "Accounts read services" ON public.shop_services FOR SELECT TO authenticated USING(active OR public.owns_shop(shop_id) OR (select public.has_role((select auth.uid()),'super_admin')));
REVOKE EXECUTE ON FUNCTION public.has_role(uuid,public.app_role),public.is_super_admin(uuid),public.owns_shop(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role),public.is_super_admin(uuid),public.owns_shop(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.guard_shop_platform_fees() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND public.is_super_admin(auth.uid()) IS NOT TRUE THEN
  IF TG_OP='UPDATE' AND (NEW.plan,NEW.per_appointment_fee_usd,NEW.monthly_subscription_usd,NEW.marketplace_fee_pct,NEW.marketplace_fee_schedule,NEW.status,NEW.owner_id) IS DISTINCT FROM (OLD.plan,OLD.per_appointment_fee_usd,OLD.monthly_subscription_usd,OLD.marketplace_fee_pct,OLD.marketplace_fee_schedule,OLD.status,OLD.owner_id) THEN RAISE EXCEPTION 'Only support can change platform fees or eligibility'; END IF;
  IF TG_OP='INSERT' THEN
   IF NEW.owner_id IS DISTINCT FROM auth.uid() OR NEW.plan NOT IN('starter','pro') THEN RAISE EXCEPTION 'Invalid shop owner or plan'; END IF;
   NEW.per_appointment_fee_usd:=9; NEW.monthly_subscription_usd:=CASE WHEN NEW.plan='pro' THEN 199 ELSE 99 END; NEW.marketplace_fee_pct:=8; NEW.marketplace_fee_schedule:='monthly';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER shops_platform_fee_guard BEFORE INSERT OR UPDATE ON public.shops FOR EACH ROW EXECUTE FUNCTION public.guard_shop_platform_fees();
CREATE OR REPLACE FUNCTION public.guard_appointment_workflow() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP='UPDATE' AND auth.uid() IS NOT NULL AND public.is_super_admin(auth.uid()) IS NOT TRUE AND public.owns_shop(OLD.shop_id) IS NOT TRUE AND NOT EXISTS(SELECT 1 FROM public.team_members WHERE shop_id=OLD.shop_id AND user_id=auth.uid() AND status='active') THEN
  IF OLD.customer_id IS DISTINCT FROM auth.uid() OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.shop_id IS DISTINCT FROM OLD.shop_id OR NEW.status NOT IN('en_route','picked_up','appointment_review','cancelled') OR (to_jsonb(NEW)-'status'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at') THEN RAISE EXCEPTION 'Customer may only update customer job stages'; END IF;
 END IF;
 IF NEW.status='appointment_closed' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status) AND NOT EXISTS(SELECT 1 FROM public.invoices i JOIN storage.objects o ON o.bucket_id='media' AND o.name=i.proof_path WHERE i.appointment_id=NEW.id AND i.status='paid') THEN RAISE EXCEPTION 'A paid invoice with uploaded proof is required before closing'; END IF;
 IF TG_OP='INSERT' AND NEW.status<>'requested' THEN RAISE EXCEPTION 'New appointments must be requested'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER appointments_workflow_guard BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_workflow();
CREATE OR REPLACE FUNCTION public.record_invoice_payment(_invoice uuid,_channel text,_date date,_reference text,_proof text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE inv public.invoices;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
 SELECT * INTO inv FROM public.invoices WHERE id=_invoice;
 IF inv.id IS NULL OR (inv.customer_id=auth.uid() OR public.owns_shop(inv.shop_id) OR public.is_super_admin(auth.uid())) IS NOT TRUE THEN RAISE EXCEPTION 'Not allowed'; END IF;
 IF _channel NOT IN('cash','zelle','cash_app','venmo','card','ach','check','other') OR _date IS NULL THEN RAISE EXCEPTION 'Valid payment channel and date required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='media' AND name=_proof AND owner_id=auth.uid()::text) THEN RAISE EXCEPTION 'Upload your payment proof before recording payment'; END IF;
 UPDATE public.invoices SET status='paid',paid_at=now(),payment_channel=_channel,payment_date=_date,payment_reference=_reference,proof_path=_proof,updated_at=now() WHERE id=_invoice;
END $$;
REVOKE EXECUTE ON FUNCTION public.record_invoice_payment(uuid,text,date,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(uuid,text,date,text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_marketplace_parts() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.shops WHERE id=NEW.shop_id AND plan='pro') THEN RAISE EXCEPTION 'Marketplace parts require a Pro shop'; END IF;
 IF TG_TABLE_NAME='appointment_parts' THEN
  IF NOT EXISTS(SELECT 1 FROM public.appointments WHERE id=NEW.appointment_id AND shop_id=NEW.shop_id) OR NEW.quantity<=0 OR NEW.unit_price<0 OR NEW.verified_by<>'human' THEN RAISE EXCEPTION 'Part must be human verified and belong to this shop appointment'; END IF;
  IF NEW.marketplace_item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.marketplace_items WHERE id=NEW.marketplace_item_id AND shop_id=NEW.shop_id AND active) THEN RAISE EXCEPTION 'Part must belong to this shop marketplace'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER appointment_parts_plan_guard BEFORE INSERT OR UPDATE ON public.appointment_parts FOR EACH ROW EXECUTE FUNCTION public.guard_marketplace_parts();
CREATE TRIGGER marketplace_items_plan_guard BEFORE INSERT OR UPDATE ON public.marketplace_items FOR EACH ROW EXECUTE FUNCTION public.guard_marketplace_parts();
CREATE OR REPLACE FUNCTION public.wake_customer_email_webhook() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM net.http_post(url:='https://tkhcdxdnfkxyhdnuhqjo.supabase.co/functions/v1/send-email',headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('event_id',NEW.id,'callback_token',NEW.callback_token),timeout_milliseconds:=10000);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.wake_customer_email_webhook() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER customer_email_event_webhook AFTER INSERT ON public.customer_email_outbox FOR EACH ROW EXECUTE FUNCTION public.wake_customer_email_webhook();
ALTER TABLE public.ai_knowledge ADD COLUMN owner_id uuid;
CREATE INDEX ai_knowledge_owner_idx ON public.ai_knowledge(owner_id);
COMMENT ON COLUMN public.ai_knowledge.owner_id IS 'Owner-scoped private assistant answers; legacy rows with null owner are not served to users.';