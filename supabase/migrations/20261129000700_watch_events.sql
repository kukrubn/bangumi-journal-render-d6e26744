begin;

-- This table starts empty. Aggregate progress, last_watched_at, old receipts and notes
-- do not establish when an individual episode was watched. Old clients keep their RPCs.
create table public.watch_events (
    owner_id uuid not null default auth.uid(),
    id uuid not null,
    entry_id uuid not null,
    episode_number integer not null check (episode_number > 0),
    watched_at timestamptz not null check (isfinite(watched_at)),
    primary key (owner_id,id),
    foreign key (owner_id,entry_id) references public.library_entries(owner_id,id) on delete cascade
);
create index watch_events_entry_idx on public.watch_events(owner_id,entry_id);
alter table public.watch_events enable row level security;
revoke all on public.watch_events from public,anon,authenticated;
grant select, insert, update, delete on public.watch_events to authenticated;
create policy owner_rows on public.watch_events for all to authenticated
    using ((select public.is_app_owner()) and owner_id=(select auth.uid()))
    with check ((select public.is_app_owner()) and owner_id=(select auth.uid()));

create or replace function public.increment_progress(p_entry_id uuid, p_request_id uuid)
returns table (watched_after integer, total_at_action integer, version_after bigint,
               advanced boolean, suggest_completion boolean, replayed boolean)
language plpgsql volatile security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    entry public.library_entries%rowtype;
    receipt app_private.progress_receipts%rowtype;
    restored public.watch_events%rowtype;
begin
    if not public.is_app_owner() then
        raise exception 'owner access required' using errcode = '42501';
    end if;
    if p_request_id is null or p_entry_id is null then
        raise exception 'entry_id and request_id are required' using errcode = '22004';
    end if;
    select e.* into entry from public.library_entries e
    where e.owner_id = actor and e.id = p_entry_id for update;
    if not found then
        raise exception 'entry not found' using errcode = 'P0002';
    end if;
    select r.* into receipt from app_private.progress_receipts r
    where r.owner_id = actor and r.entry_id = p_entry_id and r.request_id = p_request_id;
    if found then
        return query select receipt.watched_after, receipt.total_at_action, receipt.version_after,
                            receipt.advanced, receipt.suggest_completion, true;
        return;
    end if;

    -- A restored event proves the increment already happened, but carries no undo snapshot.
    select w.* into restored from public.watch_events w
    where w.owner_id = actor and w.id = p_request_id;
    if found then
        if restored.entry_id <> p_entry_id then
            raise exception 'request already belongs to another entry' using errcode = 'PJ409';
        end if;
        return query select restored.episode_number, entry.total_episodes, 0::bigint, true, false, true;
        return;
    end if;

    receipt.advanced := entry.total_episodes is null or entry.watched_episodes < entry.total_episodes;
    if receipt.advanced then
        receipt.status_before := entry.watch_status;
        receipt.watched_before := entry.watched_episodes;
        receipt.last_watched_before := entry.last_watched_at;
        update public.library_entries e
        set watched_episodes = e.watched_episodes + 1,
            watch_status = case when e.watch_status = 'planned' then 'watching'::public.watch_state else e.watch_status end,
            last_watched_at = clock_timestamp()
        where e.owner_id = actor and e.id = p_entry_id returning e.* into entry;
        insert into public.watch_events (owner_id, id, entry_id, episode_number, watched_at)
        values (actor, p_request_id, p_entry_id, entry.watched_episodes, entry.last_watched_at);
        receipt.undo_until := entry.updated_at + interval '2 minutes';
    end if;
    receipt.suggest_completion := receipt.advanced and entry.total_episodes is not null
        and entry.watched_episodes = entry.total_episodes and entry.watch_status <> 'completed';
    insert into app_private.progress_receipts
        (owner_id, entry_id, request_id, watched_after, total_at_action, version_after, advanced,
         suggest_completion, status_before, watched_before, last_watched_before, undo_until)
    values (actor, p_entry_id, p_request_id, entry.watched_episodes, entry.total_episodes, entry.version,
            receipt.advanced, receipt.suggest_completion, receipt.status_before, receipt.watched_before,
            receipt.last_watched_before, receipt.undo_until);
    return query select entry.watched_episodes, entry.total_episodes, entry.version,
                        receipt.advanced, receipt.suggest_completion, false;
end;
$$;

-- Older binaries may keep using increment_progress. New binaries call this name so an
-- installation missing this migration cannot silently advance without recording a watch.
create function public.record_episode_watch(p_entry_id uuid, p_request_id uuid)
returns table (watched_after integer, total_at_action integer, version_after bigint,
               advanced boolean, suggest_completion boolean, replayed boolean)
language sql volatile security invoker set search_path = '' as $$
    select * from public.increment_progress(p_entry_id, p_request_id);
$$;
revoke all on function public.record_episode_watch(uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_episode_watch(uuid,uuid) to authenticated;

create or replace function public.undo_progress(p_entry_id uuid, p_request_id uuid) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    current_version bigint;
    receipt app_private.progress_receipts%rowtype;
begin
    if not public.is_app_owner() then
        raise exception 'owner access required' using errcode = '42501';
    end if;
    select e.version into current_version from public.library_entries e
    where e.owner_id = actor and e.id = p_entry_id for update;
    if not found then
        raise exception 'entry not found' using errcode = 'P0002';
    end if;
    select r.* into receipt from app_private.progress_receipts r
    where r.owner_id = actor and r.entry_id = p_entry_id and r.request_id = p_request_id;
    if receipt.undone then
        return;
    end if;
    if receipt.undo_until is null or not receipt.advanced or receipt.undo_until < clock_timestamp()
       or receipt.version_after <> current_version then
        raise exception 'progress cannot be undone' using errcode = 'PJ409';
    end if;
    update public.library_entries
    set watched_episodes = receipt.watched_before, watch_status = receipt.status_before,
        last_watched_at = receipt.last_watched_before
    where owner_id = actor and id = p_entry_id;
    delete from public.watch_events
    where owner_id = actor and entry_id = p_entry_id and id = p_request_id;
    update app_private.progress_receipts set undone = true
    where owner_id = actor and entry_id = p_entry_id and request_id = p_request_id;
end;
$$;
create or replace function public.library_journal_index() returns jsonb
language sql stable security invoker set search_path = '' as $$
    select jsonb_build_object(
        'notes', coalesce((select jsonb_object_agg(entry_id,items) from (
            select entry_id,jsonb_agg(jsonb_build_object('id',id,'body',body,'episode_number',episode_number,
                  'position_seconds',position_seconds,'created_at',created_at,'version',version) order by created_at desc,id) items
            from public.notes where owner_id=(select auth.uid()) group by entry_id) n),'{}'),
        'links', coalesce((select jsonb_object_agg(entry_id,items) from (
            select entry_id,jsonb_agg(jsonb_build_object('id',id,'label',label,'url',url,'version',version) order by created_at,id) items
            from public.watch_links where owner_id=(select auth.uid()) group by entry_id) l),'{}'),
        'tags', coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by lower(name),id)
            from public.personal_tags where owner_id=(select auth.uid())),'[]'),
        'assignments', coalesce((select jsonb_object_agg(entry_id,items) from (
            select entry_id,jsonb_agg(tag_id order by tag_id) items from public.entry_tags
            where owner_id=(select auth.uid()) group by entry_id) t),'{}'),
        'watch_events', coalesce((select jsonb_agg(to_jsonb(w)-'owner_id' order by w.watched_at,w.id)
            from public.watch_events w where owner_id=(select auth.uid())),'[]'),
        'episodes', public.library_episode_index()
    );
$$;

notify pgrst,'reload schema';
commit;
