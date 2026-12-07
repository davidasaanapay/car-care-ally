CREATE VIEW public.latest_email_status WITH(security_invoker=true) AS SELECT DISTINCT ON(message_id) id,message_id,template_name,recipient_email,status,error_message,metadata,created_at FROM public.email_send_log ORDER BY message_id,created_at DESC,id DESC;
GRANT SELECT ON public.latest_email_status TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND OLD.shop_id='00b7a449-7343-45ad-8078-63fff008284c'::uuid AND current_user IN ('postgres','supabase_admin') THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'audit_log is append-only';
END $$;