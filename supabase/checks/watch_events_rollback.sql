-- Runs only against disposable fixtures. All mutations roll back.
begin;
select set_config('request.jwt.claim.sub', (select user_id::text from app_private.app_owner), true);
set local role authenticated;
do $$
declare
    film uuid;
    op uuid := gen_random_uuid();
    restored uuid := gen_random_uuid();
    replay record;
    stamp timestamptz;
    payload jsonb;
begin
    insert into public.library_entries(title_cn,total_episodes,watched_episodes,last_watched_at)
    values ('Old progress',6,3,'2025-01-01 16:05:00Z') returning id into film;
    insert into public.notes(entry_id,body,episode_number) values(film,'An old note',1);
    update public.library_entries set watched_episodes=5 where id=film;
    if exists(select from public.watch_events where entry_id=film) then
        raise exception 'aggregate progress or note created a calendar entry'; end if;
    perform public.record_episode_watch(film,op);
    select last_watched_at into strict stamp from public.library_entries where id=film;
    select * into strict replay from public.record_episode_watch(film,op);
    if not replay.replayed or not replay.advanced or replay.watched_after<>6 then
        raise exception 'increment retry changed progress'; end if;
    perform public.record_episode_watch(film,gen_random_uuid()); -- already at cap
    select public.library_journal_index()->'watch_events' into payload;
    if (select count(*) from jsonb_array_elements(payload) as e where e->>'entry_id'=film::text)<>1
       or not exists(select from public.watch_events where id=op and entry_id=film
           and episode_number=6 and watched_at=stamp) then
        raise exception 'wrong number, timestamp or episode for actual increment'; end if;
    perform public.undo_progress(film,op);
    perform public.undo_progress(film,op);
    perform public.record_episode_watch(film,op);
    if (select watched_episodes from public.library_entries where id=film)<>5
       or exists(select from public.watch_events where entry_id=film) then
        raise exception 'retry after undo recreated the event'; end if;

    -- Restored watches do not carry ephemeral receipts. Retry must preserve both progress
    -- and the original date. Shanghai midnight on leap day makes timezone loss visible.
    insert into public.watch_events(id,entry_id,episode_number,watched_at)
    values (restored,film,5,'2024-02-29T16:00:00Z');
    select * into strict replay from public.record_episode_watch(film,restored);
    if not replay.replayed or replay.watched_after<>5 or replay.version_after<>0
       or (select (watched_at at time zone 'Asia/Shanghai')::date from public.watch_events where id=restored)
           <> date '2024-03-01' then
        raise exception 'restored event retry changed progress or day'; end if;
    begin
        perform public.undo_progress(film,restored);
        raise exception 'restore invented an undo receipt';
    exception when sqlstate 'PJ409' then null; end;
    delete from public.library_entries where id=film;
    if exists(select from public.watch_events where entry_id=film) then
        raise exception 'deleting entry orphaned its watches'; end if;
    if has_table_privilege('anon','public.watch_events','select')
       or has_function_privilege('anon','public.record_episode_watch(uuid,uuid)','execute') then
        raise exception 'anonymous access to watch history'; end if;
end;
$$;
rollback;
