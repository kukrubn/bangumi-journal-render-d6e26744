begin;

-- Older increments keep their original idempotency receipts; only new ones record a reversible snapshot.
alter table app_private.progress_receipts
    add column status_before public.watch_state,
    add column watched_before integer,
    add column last_watched_before timestamptz,
    add column undo_until timestamptz,
    add column undone boolean not null default false;
grant update (undone) on app_private.progress_receipts to authenticated;

create or replace function public.increment_progress(p_entry_id uuid, p_request_id uuid)
returns table (watched_after integer, total_at_action integer, version_after bigint,
               advanced boolean, suggest_completion boolean, replayed boolean)
language plpgsql volatile security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    entry public.library_entries%rowtype;
    receipt app_private.progress_receipts%rowtype;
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

create function public.undo_progress(p_entry_id uuid, p_request_id uuid) returns void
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
    update app_private.progress_receipts set undone = true
    where owner_id = actor and entry_id = p_entry_id and request_id = p_request_id;
end;
$$;
revoke all on function public.undo_progress(uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_progress(uuid, uuid) to authenticated;

commit;
