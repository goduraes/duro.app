-- "Último acesso" também avança a cada refresh token, não só no login.
-- O Auth grava `refreshed_at` na sessão (timestamp sem fuso, em UTC) quando renova o token.
create or replace function public.sync_last_session_refresh()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set last_sign_in_at = greatest(last_sign_in_at, new.refreshed_at at time zone 'UTC')
  where id = new.user_id;
  return new;
end;
$$;

revoke execute on function public.sync_last_session_refresh() from public, anon, authenticated;

drop trigger if exists on_auth_session_refreshed on auth.sessions;
create trigger on_auth_session_refreshed
  after update of refreshed_at on auth.sessions
  for each row
  when (old.refreshed_at is distinct from new.refreshed_at)
  execute function public.sync_last_session_refresh();

-- Traz os refreshes que já aconteceram nas sessões existentes.
update public.profiles p
set last_sign_in_at = greatest(p.last_sign_in_at, s.refreshed_at)
from (
  select user_id, max(refreshed_at at time zone 'UTC') as refreshed_at
  from auth.sessions
  group by user_id
) s
where s.user_id = p.id;
