begin;

-- Additive metadata: pre-existing progress and chapter rows have unknown lengths until
-- a source refresh or a deliberate per-title edit. Earlier clients can omit both fields.
alter table public.episode_schedule add column duration_seconds integer check (duration_seconds > 0);
alter table public.library_entries add column average_duration_seconds integer check (average_duration_seconds > 0);

-- The original whitelist was an unnamed table constraint. Find it by its column,
-- so PostgreSQL's generated name is immaterial on both existing and new installs.
do $$
declare whitelist name;
begin
    select c.conname into strict whitelist from pg_catalog.pg_constraint c
        join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attname='locked_fields'
        where c.conrelid='public.library_entries'::regclass and c.contype='c' and c.conkey=array[a.attnum];
    execute format('alter table public.library_entries drop constraint %I',whitelist);
end;
$$;
alter table public.library_entries add constraint library_entries_locked_fields_check
    check (array_position(locked_fields,null) is null and locked_fields <@ array[
        'title_cn','title_original','cover_url','platform','meta_tags','community_tags',
        'total_episodes','premiere_date','end_date','air_weekday','release_pattern','average_duration_seconds'
    ]::text[]);

-- Publish only a complete source snapshot. A slow request cannot replace a newer snapshot.
create or replace function public.replace_episode_schedule(
    p_entry_id uuid, p_bangumi_id integer, p_previous_fetch timestamptz default null,
    p_episodes jsonb default null, p_calendar_weekday integer default null
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    entry public.library_entries%rowtype;
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    select * into strict entry from public.library_entries where owner_id=actor and id=p_entry_id for update;
    if entry.bangumi_id is null or entry.bangumi_id is distinct from p_bangumi_id
       or entry.schedule_fetched_at is distinct from p_previous_fetch then return false; end if;
    if jsonb_typeof(p_episodes) is distinct from 'array' or p_calendar_weekday not between 1 and 7 then
        raise exception 'Invalid schedule snapshot' using errcode='22023';
    end if;

    with source as materialized (
        select ep.* from jsonb_to_recordset(p_episodes) as ep(id integer,sort_no numeric,episode_no numeric,title text,air_date date,duration_seconds integer)
        where not exists (select 1 from public.episode_schedule m
            where m.owner_id=actor and m.entry_id=p_entry_id and m.manually_edited and m.bangumi_episode_id is null
              and (m.sort_no=ep.sort_no or coalesce(m.episode_no,m.sort_no)=ep.episode_no))
    ), obsolete as (
        delete from public.episode_schedule s
        where s.owner_id=actor and s.entry_id=p_entry_id and not s.manually_edited
          and not exists (select 1 from source where source.id=s.bangumi_episode_id)
    )
    insert into public.episode_schedule as s(owner_id,entry_id,bangumi_episode_id,sort_no,episode_no,title,air_date,duration_seconds)
    select actor,p_entry_id,ep.id,ep.sort_no,ep.episode_no,ep.title,ep.air_date,ep.duration_seconds
    from source ep
    on conflict (owner_id,entry_id,bangumi_episode_id) do update
    set sort_no=excluded.sort_no, episode_no=excluded.episode_no, title=excluded.title, air_date=excluded.air_date,
        duration_seconds=coalesce(excluded.duration_seconds,s.duration_seconds)
    where not s.manually_edited and (s.sort_no,s.episode_no,s.title,s.air_date,s.duration_seconds)
             is distinct from (excluded.sort_no,excluded.episode_no,excluded.title,excluded.air_date,coalesce(excluded.duration_seconds,s.duration_seconds));

    update public.library_entries set
        schedule_fetched_at=clock_timestamp(),
        calendar_seen_on=case when p_calendar_weekday is not null then (now() at time zone 'Asia/Shanghai')::date else calendar_seen_on end,
        air_weekday=case when p_calendar_weekday is not null and not ('air_weekday'=any(locked_fields))
                         then p_calendar_weekday else air_weekday end,
        release_pattern=case when p_calendar_weekday is not null and not ('release_pattern'=any(locked_fields))
                             then 'weekly'::public.release_pattern else release_pattern end
    where owner_id=actor and id=p_entry_id;
    return true;
end;
$$;

-- One page, including all accepted rows, counters and the next offset, is a single transaction.
create or replace function public.apply_collection_page(
    p_run_id uuid, p_offset integer, p_count integer, p_total integer, p_rows jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
    actor uuid := auth.uid();
    job public.sync_runs%rowtype;
    current_entry public.library_entries%rowtype;
    candidate public.library_entries%rowtype;
    item jsonb;
    changes jsonb;
    source_id integer;
    inserted integer := 0;
    matched_rows integer := 0;
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    select * into strict job from public.sync_runs where owner_id=actor and id=p_run_id for update;
    if job.state <> 'running' or job.next_offset <> p_offset then return to_jsonb(job); end if;
    if p_count is null or p_count not between 0 and 20 or p_total is null or p_total < 0
       or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>p_count then
        raise exception 'invalid page' using errcode='22023';
    end if;
    -- Lock in stable Bangumi ID order when two different usernames share titles.
    for item in select value from jsonb_array_elements(p_rows) order by (value->>'id')::integer loop
        source_id := (item->>'id')::integer;
        changes := item->'patch';
        select * into current_entry from public.library_entries
          where owner_id=actor and bangumi_id=source_id for update;
        if found then
            if current_entry.version is distinct from (item->>'version')::bigint then
                raise exception 'shelf changed' using errcode='40001';
            end if;
            if changes <> '{}'::jsonb then
                candidate := jsonb_populate_record(current_entry,changes);
                update public.library_entries set
                    title_cn=candidate.title_cn,title_original=candidate.title_original,cover_url=candidate.cover_url,
                    platform=candidate.platform,meta_tags=candidate.meta_tags,community_tags=candidate.community_tags,
                    average_duration_seconds=candidate.average_duration_seconds,
                    total_episodes=candidate.total_episodes,premiere_date=candidate.premiere_date,end_date=candidate.end_date,
                    watch_status=candidate.watch_status,watched_episodes=candidate.watched_episodes,
                    personal_rating=candidate.personal_rating,review=candidate.review
                  where owner_id=actor and id=current_entry.id;
            end if;
            matched_rows:=matched_rows+1;
        else
            if item->>'version' is not null then raise exception 'shelf changed' using errcode='40001'; end if;
            candidate:=jsonb_populate_record(null::public.library_entries,changes);
            insert into public.library_entries(owner_id,bangumi_id,title_cn,title_original,cover_url,platform,meta_tags,
                community_tags,average_duration_seconds,total_episodes,premiere_date,end_date,watch_status,watched_episodes,personal_rating,review)
            values(actor,source_id,candidate.title_cn,candidate.title_original,candidate.cover_url,candidate.platform,
                coalesce(candidate.meta_tags,'{}'),coalesce(candidate.community_tags,'{}'),candidate.average_duration_seconds,candidate.total_episodes,
                candidate.premiere_date,candidate.end_date,candidate.watch_status,coalesce(candidate.watched_episodes,0),
                candidate.personal_rating,candidate.review)
            on conflict(owner_id,bangumi_id) do nothing;
            if not found then raise exception 'shelf changed' using errcode='40001'; end if;
            inserted:=inserted+1;
        end if;
    end loop;
    update public.sync_runs set next_offset=p_offset+p_count,total_hint=p_total,
        added=added+inserted,matched=matched+matched_rows,skipped=skipped+p_count-inserted-matched_rows,
        state=case when p_count=0 or p_offset+p_count>=p_total then 'done' else 'running' end,
        retry_at=null,last_error=null
    where owner_id=actor and id=p_run_id returning * into job;
    return to_jsonb(job);
end;
$$;
-- Owner-scoped catalogue projection shared by the shelf and dashboard, without private notes or history.
create or replace function public.library_episode_index() returns jsonb
language sql stable security invoker set search_path='' as $$
    select coalesce(jsonb_object_agg(entry_id,episodes),'{}'::jsonb)
    from (
        select entry_id,jsonb_agg(jsonb_build_object(
            'sort_no',sort_no,'episode_no',episode_no,'air_date',air_date,'title',title,'duration_seconds',duration_seconds
        ) order by sort_no,id) episodes
        from public.episode_schedule where owner_id=(select auth.uid()) group by entry_id
    ) s;
$$;
revoke all on function public.library_episode_index() from public,anon,authenticated;
grant execute on function public.library_episode_index() to authenticated;
notify pgrst,'reload schema';
commit;
