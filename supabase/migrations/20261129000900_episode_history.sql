begin;

create index watch_events_episode_idx on public.watch_events(owner_id,entry_id,episode_number);

-- Lock the same entry as +1 / undo. The version also protects corrections and retries.
create function public.save_watch_range(p_entry_id uuid, p_version bigint, p_first integer,
    p_last integer, p_day date, p_mode text, p_event_id uuid)
returns table (affected integer, version_after bigint)
language plpgsql volatile security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    item public.library_entries%rowtype;
    moment timestamptz;
    prior timestamptz;
    today date := (now() at time zone 'Asia/Shanghai')::date;
begin
    if not public.is_app_owner() then raise exception 'access denied' using errcode='42501'; end if;
    select * into item from public.library_entries
      where owner_id=actor and id=p_entry_id for update;
    if not found then raise exception 'not found' using errcode='P0002'; end if;
    if p_version is distinct from item.version then
      raise exception 'stale entry' using errcode='PJ409';
    end if;
    if p_day is null or p_day not between date '1900-01-01' and today
      or p_mode is null or p_mode not in ('advance','history','correct')
      or p_first is null or p_first < 1 or p_last is null or p_last < p_first
      or p_last::bigint-p_first >= 500
      or (p_mode='advance' and (p_first <> item.watched_episodes::bigint+1 or p_last > item.total_episodes))
      or (p_mode='history' and p_last > item.watched_episodes)
      or (p_mode='correct' and (p_first<>p_last or p_event_id is null))
      or (p_mode<>'correct' and p_event_id is not null) then
      raise exception 'invalid episode range' using errcode='22023';
    end if;
    moment := case when p_day=today then clock_timestamp()
                   else (p_day + time '12:00') at time zone 'Asia/Shanghai' end;
    if p_mode='correct' then
      select watched_at into prior from public.watch_events
        where owner_id=actor and entry_id=p_entry_id and episode_number=p_first and id=p_event_id for update;
      if not found then raise exception 'event changed' using errcode='PJ409'; end if;
      update public.watch_events set watched_at=moment
        where owner_id=actor and entry_id=p_entry_id and id=p_event_id
          and (watched_at at time zone 'Asia/Shanghai')::date <> p_day;
    else
      insert into public.watch_events(owner_id,id,entry_id,episode_number,watched_at)
      select actor,gen_random_uuid(),p_entry_id,n,moment from generate_series(p_first,p_last) n
        where p_mode='advance' or not exists (
          select from public.watch_events w where w.owner_id=actor and w.entry_id=p_entry_id
            and w.episode_number=n);
    end if;
    get diagnostics affected = row_count;
    version_after := item.version;
    if affected>0 then
      update public.library_entries e set
        watched_episodes=case when p_mode='advance' then p_last else e.watched_episodes end,
        watch_status=case when p_mode='advance' and e.watch_status='planned'
          then 'watching'::public.watch_state else e.watch_status end,
        last_watched_at=case when p_mode='correct' and e.last_watched_at=prior
          then (select max(watched_at) from public.watch_events where owner_id=actor and entry_id=p_entry_id)
          else greatest(e.last_watched_at,moment) end
      where e.owner_id=actor and e.id=p_entry_id returning e.version into version_after;
    end if;
    return next;
end;
$$;
revoke all on function public.save_watch_range(uuid,bigint,integer,integer,date,text,uuid) from public,anon;
grant execute on function public.save_watch_range(uuid,bigint,integer,integer,date,text,uuid) to authenticated;
commit;
