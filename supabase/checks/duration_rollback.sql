-- Integration fixture for a disposable migrated database. All changes roll back.
begin;
do $$
declare actor uuid;
begin
    select user_id into strict actor from app_private.app_owner;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
end;
$$;
set local role authenticated;
do $$
declare
    entry uuid;
    subject integer := 2147483647;
    stamp timestamptz;
    chapters jsonb;
    file jsonb;
    another uuid := gen_random_uuid();
    source jsonb := '[{"id":10,"episode_no":1,"sort_no":1,"title":"Long premiere","duration_seconds":2402},
                      {"id":11,"episode_no":2,"sort_no":2,"duration_seconds":1178},
                      {"id":12,"episode_no":3,"sort_no":3,"duration_seconds":null}]';
begin
    while exists(select 1 from public.library_entries where bangumi_id=subject) loop
        subject := subject - 1;
    end loop;
    insert into public.library_entries(bangumi_id,title_cn,watched_episodes) values(subject,'Duration test',3)
        returning id into entry;
    if (select average_duration_seconds from public.library_entries where id=entry) is not null then
        raise exception 'New entry acquired an unsourced per-title duration';
    end if;
    perform public.replace_episode_schedule(entry,subject,null,source,null);
    select schedule_fetched_at into strict stamp from public.library_entries where id=entry;
    -- Old clients omit the new fields. A legacy refresh must preserve previously sourced lengths.
    perform public.replace_episode_schedule(entry,subject,stamp,
        '[{"id":10,"episode_no":1,"sort_no":1,"title":"Updated"},
          {"id":11,"episode_no":2,"sort_no":2},{"id":12,"episode_no":3,"sort_no":3}]',null);
    chapters := public.library_episode_index()->(entry::text);
    if jsonb_array_length(chapters) is distinct from 3
       or chapters#>>'{0,duration_seconds}' is distinct from '2402'
       or chapters#>>'{1,duration_seconds}' is distinct from '1178'
       or chapters#>'{2,duration_seconds}' is distinct from 'null'::jsonb
       or chapters#>>'{0,title}' is distinct from 'Updated'
       or public.library_journal_index()->'episodes'->(entry::text) is distinct from chapters then
        raise exception 'Episode duration persistence or owner-scoped projection failed';
    end if;
    update public.library_entries set average_duration_seconds=1300,locked_fields=array['average_duration_seconds'] where id=entry;
    file := public.backup_snapshot()->'tables';
    if not (file->'library_entries' @> jsonb_build_array(jsonb_build_object('id',entry,'average_duration_seconds',1300)))
       or not (file->'episode_schedule' @> jsonb_build_array(jsonb_build_object('entry_id',entry,'bangumi_episode_id',11,'duration_seconds',1178))) then
        raise exception 'Backup lost source lengths';
    end if;
    perform set_config('request.jwt.claim.sub',another::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',another,'role','authenticated')::text,true);
    if public.library_episode_index() ? (entry::text) or has_function_privilege('anon','public.library_episode_index()','execute') then
        raise exception 'Catalogue durations visible outside their account';
    end if;
end;
$$;
rollback;
select 'Duration PASS' as result;
