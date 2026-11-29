begin;
select set_config('request.jwt.claim.sub', (select user_id::text from app_private.app_owner), true);
set local role authenticated;
do $$
declare
    film uuid;
    op uuid := gen_random_uuid();
    other_op uuid := gen_random_uuid();
    previous_date timestamptz := '2026-01-13 10:00:00Z';
    e public.library_entries%rowtype;
begin
    insert into public.library_entries(title_cn, total_episodes, last_watched_at)
    values ('撤销进度测试', 1, previous_date) returning id into film;
    perform public.increment_progress(film, op);
    -- At the episode cap a new request is a no-op. Its undo must not undo somebody else's increment.
    perform public.increment_progress(film, other_op);
    begin
        perform public.undo_progress(film, other_op);
        raise exception 'a capped operation was reversible';
    exception when sqlstate 'PJ409' then null; end;
    perform public.undo_progress(film, op);
    select * into strict e from public.library_entries where id = film;
    if e.watched_episodes <> 0 or e.watch_status <> 'planned' or e.last_watched_at is distinct from previous_date
       or e.version <> 3 then raise exception 'the prior episode/status/time were not restored'; end if;
    perform public.increment_progress(film, op); -- original retry cannot advance the entry again
    perform public.undo_progress(film, op); -- repeated undo cannot touch version
    if (select version from public.library_entries where id = film) <> e.version then
        raise exception 'progress replay mutated the restored entry';
    end if;

    op := gen_random_uuid();
    perform public.increment_progress(film, op);
    update public.library_entries set watch_status = 'completed', personal_rating = 9 where id = film;
    begin
        perform public.undo_progress(film, op);
        raise exception 'undo overwrote a newer completion and rating';
    exception when sqlstate 'PJ409' then null; end;

    insert into public.library_entries(title_cn) values ('跨设备进度测试') returning id into film;
    op := gen_random_uuid();
    perform public.increment_progress(film, op);
    perform public.increment_progress(film, gen_random_uuid());
    begin
        perform public.undo_progress(film, op);
        raise exception 'undo overwrote a newer increment';
    exception when sqlstate 'PJ409' then null; end;
    select * into strict e from public.library_entries where id = film;
    if e.watched_episodes <> 2 then raise exception 'other device progress lost'; end if;

    op := gen_random_uuid();
    insert into app_private.progress_receipts(owner_id, entry_id, request_id, watched_after, version_after,
        advanced, suggest_completion) values (auth.uid(), film, op, 2, e.version, true, false);
    begin
        perform public.undo_progress(film, op);
        raise exception 'legacy receipt was incorrectly reversible';
    exception when sqlstate 'PJ409' then null; end;
    op := gen_random_uuid();
    insert into app_private.progress_receipts(owner_id, entry_id, request_id, watched_after, version_after,
        advanced, suggest_completion, status_before, watched_before, undo_until)
    values (auth.uid(), film, op, 2, e.version, true, false, 'watching', 1, now() - interval '1 day');
    begin
        perform public.undo_progress(film, op);
        raise exception 'expired undo was accepted';
    exception when sqlstate 'PJ409' then null; end;
    if has_function_privilege('anon','public.undo_progress(uuid,uuid)','execute') then
        raise exception 'anonymous undo should be unavailable';
    end if;
end;
$$;
rollback;
