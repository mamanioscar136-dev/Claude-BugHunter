-- TOTORA AI — log_audit solo acepta las acciones que el panel registra.
-- log_audit es ejecutable por usuarios con sesión (también vía /rest/v1/rpc/log_audit).
-- Sin esta lista, un usuario podría escribir en su propio registro entradas
-- engañosas (p. ej. "deploy.production" o decisiones "denied") que parecen del sistema.
-- Las acciones del agente, del worker y del cron se escriben con el rol de servicio.

create or replace function public.log_audit(p_action text, p_target text, p_decision text, p_details jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'No autenticado' using errcode = '28000'; end if;
  if p_action is null or p_action not in (
       'project.create','project.update','task.create','settings.update',
       'schedule.create','schedule.update','memory.create','memory.forget','github.link') then
    raise exception 'Acción de auditoría no permitida: %', p_action using errcode = '42501';
  end if;
  if p_decision is distinct from 'allowed' then
    raise exception 'Decisión de auditoría no permitida' using errcode = '42501';
  end if;
  insert into public.audit_log (owner_id, actor, action, target, decision, details)
  values (auth.uid(), 'user:' || auth.uid(), p_action, left(p_target, 200), 'allowed',
          coalesce(p_details, '{}'::jsonb));
end $$;

revoke execute on function public.log_audit(text, text, text, jsonb) from public, anon;
grant execute on function public.log_audit(text, text, text, jsonb) to authenticated;
