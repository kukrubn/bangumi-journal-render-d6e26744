begin;
-- Private to the server role. No password, reset token or profile in portable library exports.
create table app_private.account_settings (
  uid uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '' check (length(nickname)<=24),
  avatar text not null default '🍃' check (octet_length(avatar)<=65536),
  owner_hash text check (owner_hash ~ '^[0-9a-f]{32}:[0-9a-f]{128}$'),
  reset_digest text unique check (reset_digest ~ '^[0-9a-f]{64}$'),
  reset_until timestamptz,
  check ((reset_digest is null) = (reset_until is null))
);
alter table app_private.account_settings enable row level security;
revoke all on app_private.account_settings from public, anon, authenticated;

create function app_private.owner_override(p_uid uuid) returns text
language sql stable security definer set search_path='' as $$
  select s.owner_hash from app_private.account_settings s
    join app_private.app_owner a on a.user_id=s.uid where s.uid=p_uid;
$$;

create function app_private.profile(p_uid uuid, p_name text default null, p_avatar text default null)
returns table(nickname text,avatar text) language plpgsql volatile security definer set search_path='' as $$
begin
  if not exists(select from app_private.app_owner where user_id=p_uid)
    and not exists(select from app_private.accounts where uid=p_uid) then raise insufficient_privilege; end if;
  if p_name is not null then
    insert into app_private.account_settings(uid,nickname,avatar) values(p_uid,p_name,p_avatar)
      on conflict(uid) do update set nickname=excluded.nickname, avatar=excluded.avatar;
  end if;
  return query select s.nickname,s.avatar from app_private.account_settings s where s.uid=p_uid;
end;
$$;

create function app_private.issue_reset(p_actor uuid,p_target uuid,p_digest text)
returns timestamptz language plpgsql volatile security definer set search_path='' as $$
declare deadline timestamptz;
begin
  perform app_private.require_invite_admin(p_actor);
  if p_target is distinct from p_actor and not exists(select from app_private.accounts where uid=p_target)
    then raise insufficient_privilege; end if;
  insert into app_private.account_settings(uid,reset_digest,reset_until)
    values(p_target,p_digest,clock_timestamp()+interval '30 minutes')
    on conflict(uid) do update set reset_digest=excluded.reset_digest, reset_until=excluded.reset_until
    returning reset_until into deadline;
  return deadline;
end;
$$;

create function app_private.reset_available(p_digest text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from app_private.account_settings where reset_digest=p_digest and reset_until>now());
$$;

-- Change with the verified previous hash, or consume the single live reset digest.
-- The per-account row serializes both operations, including simultaneous reset submissions.
create function app_private.replace_password(p_uid uuid,p_expected text,p_digest text,p_new text)
returns void language plpgsql volatile security definer set search_path='' as $$
declare target uuid; current_hash text; is_admin boolean;
begin
  if p_new is null or p_new !~ '^[0-9a-f]{32}:[0-9a-f]{128}$' then
    raise exception 'invalid password' using errcode='22023';
  end if;
  if p_digest is not null then
    if p_uid is not null or p_expected is not null then raise insufficient_privilege; end if;
    select uid into target from app_private.account_settings
      where reset_digest=p_digest and reset_until>clock_timestamp() for update;
    if not found then raise exception 'reset not available' using errcode='PJ410'; end if;
  else
    target:=p_uid;
    insert into app_private.account_settings(uid) values(target) on conflict do nothing;
    perform 1 from app_private.account_settings where uid=target for update;
  end if;
  is_admin:=exists(select from app_private.app_owner where user_id=target);
  if is_admin then
    select owner_hash into current_hash from app_private.account_settings where uid=target;
  else
    select password_hash into current_hash from app_private.accounts where uid=target for update;
    if not found then raise insufficient_privilege; end if;
  end if;
  if p_digest is null and current_hash is distinct from p_expected then
    raise exception 'password changed' using errcode='PJ409';
  end if;
  if not is_admin then update app_private.accounts set password_hash=p_new where uid=target; end if;
  update app_private.account_settings set owner_hash=case when is_admin then p_new end,
    reset_digest=null,reset_until=null where uid=target;
end;
$$;

revoke all on function app_private.owner_override(uuid), app_private.profile(uuid,text,text), app_private.reset_available(text),
  app_private.issue_reset(uuid,uuid,text), app_private.replace_password(uuid,text,text,text)
  from public,anon,authenticated;
do $$
declare runtime name;
begin
  if to_regclass('journal_cloud.installation') is not null then
    select r.rolname into strict runtime from journal_cloud.installation i
      join pg_catalog.pg_roles r on r.oid=i.runtime_role where i.singleton
      and r.rolcanlogin and not r.rolsuper and not r.rolbypassrls and not r.rolinherit;
    execute format('grant execute on function app_private.owner_override(uuid), app_private.profile(uuid,text,text), app_private.reset_available(text),
      app_private.issue_reset(uuid,uuid,text), app_private.replace_password(uuid,text,text,text) to %I',runtime);
  end if;
end;
$$;
notify pgrst,'reload schema';
commit;
