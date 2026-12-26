begin;
-- The existing owner policy, version trigger, backup and change feed cover this column.
-- NULL represents accounts created before v1.3 and users without customized preferences.
alter table public.user_settings add column organizer jsonb
    check (organizer is null or (
        jsonb_typeof(organizer) = 'object' and organizer ?& array['series','reminders']
        and jsonb_typeof(organizer->'series') = 'array'
        and jsonb_typeof(organizer->'reminders') = 'object'
        and octet_length(organizer::text) <= 1048576
    ));

-- Include the organizer once on initial load, then only when settings change.
create or replace function public.read_shelf_changes(p_since bigint) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
    actor uuid:=auth.uid();
    head bigint;
    base jsonb;
    patch jsonb:='{}';
    changed record;
    part jsonb;
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    head:=coalesce((select revision from app_private.shelf_heads where owner_id=actor),0);
    if p_since=head then return jsonb_build_object('kind','same','cursor',head::text); end if;
    select jsonb_build_object('cursor',head::text,'minutes',coalesce(s.minutes_per_episode,24),
        'settingsVersion',s.version) into base from (select 1) v
        left join public.user_settings s on s.owner_id=actor;
    if p_since is null or p_since<0 or p_since>head then
        return base || jsonb_build_object('kind','full',
            'organizer',(select organizer from public.user_settings where owner_id=actor),
            'entries',coalesce((select jsonb_agg(to_jsonb(e) order by e.id)
                from public.library_entries e where e.owner_id=actor),'[]'),
            'index',public.library_journal_index());
    end if;

    for changed in select section,array_agg(item) ids from app_private.shelf_changes
        where owner_id=actor and revision>p_since group by section
    loop
        case changed.section
        when 'entries' then
            select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]') into part
                from public.library_entries e where e.owner_id=actor and e.id=any(changed.ids);
            patch:=patch||jsonb_build_object('removed',coalesce((select jsonb_agg(i)
                from unnest(changed.ids) i where not exists(select from public.library_entries
                    where owner_id=actor and id=i)),'[]'));
        when 'tags' then
            select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by lower(name),id),'[]')
              into part from public.personal_tags where owner_id=actor;
        when 'notes' then
            select jsonb_object_agg(i,coalesce((select jsonb_agg(jsonb_build_object(
                'id',id,'body',body,'episode_number',episode_number,'position_seconds',position_seconds,
                'created_at',created_at,'version',version) order by created_at desc,id)
                from public.notes where owner_id=actor and entry_id=i),'[]')) into part from unnest(changed.ids) i;
        when 'links' then
            select jsonb_object_agg(i,coalesce((select jsonb_agg(jsonb_build_object(
                'id',id,'label',label,'url',url,'version',version) order by created_at,id)
                from public.watch_links where owner_id=actor and entry_id=i),'[]')) into part from unnest(changed.ids) i;
        when 'assignments' then
            select jsonb_object_agg(i,coalesce((select jsonb_agg(tag_id order by tag_id)
                from public.entry_tags where owner_id=actor and entry_id=i),'[]')) into part from unnest(changed.ids) i;
        when 'episodes' then
            select jsonb_object_agg(i,coalesce((select jsonb_agg(jsonb_build_object(
                'sort_no',sort_no,'episode_no',episode_no,'air_date',air_date,
                'title',title,'duration_seconds',duration_seconds) order by sort_no,id)
                from public.episode_schedule where owner_id=actor and entry_id=i),'[]')) into part from unnest(changed.ids) i;
        when 'events' then
            select jsonb_object_agg(i,coalesce((select jsonb_agg(to_jsonb(w)-'owner_id' order by watched_at,id)
                from public.watch_events w where w.owner_id=actor and w.entry_id=i),'[]')) into part from unnest(changed.ids) i;
        when 'settings' then
            base:=base || jsonb_build_object('organizer',
                (select organizer from public.user_settings where owner_id=actor));
            continue;
        else raise exception 'Unknown shelf section';
        end case;
        patch:=patch || jsonb_build_object(changed.section,part);
    end loop;
    return base || jsonb_build_object('kind','delta','patch',patch);
end;
$$;
notify pgrst,'reload schema';
commit;
