begin;

-- A cursor belongs to one owner. Writers serialize on that owner's counter so
-- a late commit cannot hide behind a higher cursor already observed by a reader.
create table app_private.shelf_heads (
    owner_id uuid primary key references auth.users(id) on delete cascade,
    revision bigint not null check (revision > 0)
);
create table app_private.shelf_changes (
    owner_id uuid not null references app_private.shelf_heads(owner_id) on delete cascade,
    section text not null,
    item uuid not null,
    revision bigint not null,
    primary key(owner_id,section,item)
);
create index shelf_changes_since on app_private.shelf_changes(owner_id,revision);

-- Retain only the identity and digest of a queued action. Retried requests can
-- acknowledge a previous commit without ever replaying its payload.
create table app_private.shelf_actions (
    owner_id uuid not null,
    id uuid not null,
    entry_id uuid not null,
    fingerprint bytea not null,
    primary key (owner_id,id),
    foreign key (owner_id,entry_id) references public.library_entries(owner_id,id) on delete cascade
);
create index shelf_actions_entry on app_private.shelf_actions(owner_id,entry_id);
do $$
declare relation regclass;
begin
    foreach relation in array array['app_private.shelf_heads'::regclass,
        'app_private.shelf_changes'::regclass,'app_private.shelf_actions'::regclass] loop
        execute format('alter table %s enable row level security',relation);
        execute format('revoke all on %s from public,anon,authenticated',relation);
        execute format('grant select on %s to authenticated',relation);
        execute format('create policy owner_read on %s for select to authenticated
          using ((select public.is_app_owner()) and owner_id=(select auth.uid()))',relation);
    end loop;
end;
$$;
grant insert on app_private.shelf_actions to authenticated;
create policy owner_insert on app_private.shelf_actions for insert to authenticated
    with check ((select public.is_app_owner()) and owner_id=(select auth.uid()));

-- One mark per changed section per title, including tombstones. Statement
-- transition tables collapse a bulk import or 500 episode writes into one pass.
create function app_private.mark_shelf_changes() returns trigger
language plpgsql security definer set search_path='' as $$
declare
    affected record;
    next_rev bigint;
    sources text := format('select owner_id, %I as item from changed_rows',tg_argv[1]);
begin
    if tg_op='UPDATE' then
        sources:=sources || format(' union all select owner_id,%I from old_rows',tg_argv[1]);
    end if;
    for affected in execute 'select owner_id,array_agg(distinct item) as ids from (' ||
        sources || ') s group by owner_id order by owner_id'
    loop
        -- An auth.users cascade must not recreate the deleted account's clock.
        if not exists(select from auth.users where id=affected.owner_id) then continue; end if;
        insert into app_private.shelf_heads as h(owner_id,revision) values (affected.owner_id,1)
          on conflict(owner_id) do update set revision=h.revision+1 returning revision into next_rev;
        insert into app_private.shelf_changes(owner_id,section,item,revision)
          select affected.owner_id,tg_argv[0],v,next_rev from unnest(affected.ids) v
          on conflict(owner_id,section,item) do update set revision=excluded.revision;
    end loop;
    return null;
end;
$$;
revoke all on function app_private.mark_shelf_changes() from public,anon,authenticated;
do $$
declare
    spec record;
    tail text;
begin
    for spec in select * from (values
        ('library_entries','entries','id'), ('episode_schedule','episodes','entry_id'),
        ('watch_events','events','entry_id'), ('notes','notes','entry_id'),
        ('watch_links','links','entry_id'), ('entry_tags','assignments','entry_id'),
        ('personal_tags','tags','owner_id'), ('user_settings','settings','owner_id')
    ) as t(rel,section,keyfield)
    loop
        tail:=format(' for each statement execute function app_private.mark_shelf_changes(%L,%L)',
            spec.section,spec.keyfield);
        execute format('create trigger shelf_insert after insert on public.%I referencing new table as changed_rows',spec.rel)||tail;
        execute format('create trigger shelf_update after update on public.%I referencing new table as changed_rows old table as old_rows',spec.rel)||tail;
        execute format('create trigger shelf_delete after delete on public.%I referencing old table as changed_rows',spec.rel)||tail;
    end loop;
end;
$$;

-- STABLE keeps the cursor, rows and child collections on the same MVCC snapshot.
-- A missing cursor always fetches the original rows, including pre-migration titles.
create function public.read_shelf_changes(p_since bigint) returns jsonb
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
        when 'settings' then continue;
        else raise exception 'Unknown shelf section';
        end case;
        patch:=patch || jsonb_build_object(changed.section,part);
    end loop;
    return base || jsonb_build_object('kind','delta','patch',patch);
end;
$$;
revoke all on function public.read_shelf_changes(bigint) from public,anon,authenticated;
grant execute on function public.read_shelf_changes(bigint) to authenticated;

-- A single round trip combines a version-checked write, deduplication and the
-- incremental reply. Old +1, undo, history, restore and import endpoints stay valid.
create function public.apply_shelf_action(p_action jsonb,p_since bigint) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
    actor uuid:=auth.uid();
    op uuid:=(p_action->>'id')::uuid;
    eid uuid:=(p_action->>'entryId')::uuid;
    kind text:=p_action->>'kind';
    moment timestamptz:=(p_action->>'at')::timestamptz;
    expected bigint:=(p_action->>'version')::bigint;
    fingerprint bytea:=sha256(convert_to(p_action::text,'UTF8'));
    prior app_private.shelf_actions%rowtype;
    e public.library_entries%rowtype;
    before_update public.library_entries%rowtype;
    result record;
    target uuid;
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    if op is null or eid is null or moment is null or not isfinite(moment)
        or moment < date '1900-01-01' or moment>clock_timestamp()+interval '10 minutes' then
        raise exception 'Invalid action' using errcode='22023';
    end if;
    select * into e from public.library_entries where owner_id=actor and id=eid for update;
    if not found then raise exception 'Missing entry' using errcode='P0002'; end if;
    select * into prior from app_private.shelf_actions where owner_id=actor and id=op;
    if found then
        if prior.fingerprint is distinct from fingerprint then
            raise exception 'Reused operation id' using errcode='PJ409';
        end if;
        return public.read_shelf_changes(p_since);
    end if;

    moment:=least(moment,clock_timestamp());
    if kind in ('progress','undo','history','complete') and expected is distinct from e.version then
        raise exception 'Entry changed' using errcode='PJ409';
    end if;
    case kind
    when 'progress' then
        if e.watched_episodes>=coalesce(e.total_episodes,2147483647)
           or exists(select from public.watch_events where owner_id=actor and id=op)
           or exists(select from app_private.progress_receipts where owner_id=actor and entry_id=eid and request_id=op)
        then raise exception 'Progress changed' using errcode='PJ409'; end if;
        before_update:=e;
        update public.library_entries set watched_episodes=watched_episodes+1,
            watch_status=case when watch_status='planned' then 'watching'::public.watch_state else watch_status end,
            last_watched_at=moment where owner_id=actor and id=eid returning * into e;
        insert into public.watch_events(owner_id,id,entry_id,episode_number,watched_at)
            values(actor,op,eid,e.watched_episodes,moment);
        insert into app_private.progress_receipts(owner_id,entry_id,request_id,watched_after,total_at_action,
            version_after,advanced,suggest_completion,status_before,watched_before,last_watched_before,undo_until)
            values(actor,eid,op,e.watched_episodes,e.total_episodes,e.version,true,
                e.total_episodes is not null and e.total_episodes=e.watched_episodes and e.watch_status<>'completed',
                before_update.watch_status,before_update.watched_episodes,before_update.last_watched_at,
                clock_timestamp()+interval '2 minutes');
    when 'undo' then
        if not exists(select from public.watch_events where owner_id=actor and entry_id=eid
            and id=(p_action->>'requestId')::uuid) then
            raise exception 'Watch already undone' using errcode='PJ409';
        end if;
        perform public.undo_progress(eid,(p_action->>'requestId')::uuid);
    when 'history' then
        select * into result from public.save_watch_range(eid,expected,(p_action->>'first')::int,
            (p_action->>'last')::int,(p_action->>'day')::date,p_action->>'mode',(p_action->>'eventId')::uuid);
    when 'complete' then
        if e.total_episodes is null or e.watched_episodes<>e.total_episodes then
            raise exception 'Progress changed' using errcode='PJ409';
        end if;
        update public.library_entries set watch_status='completed',personal_rating=(p_action->>'rating')::int
            where owner_id=actor and id=eid;
    when 'note' then
        target:=(p_action->>'noteId')::uuid;
        if p_action->>'method'='POST' then
            insert into public.notes(owner_id,id,entry_id,body,episode_number,position_seconds,created_at,updated_at)
              values(actor,target,eid,p_action->>'body',(p_action->>'episode_number')::int,
                (p_action->>'position_seconds')::int,moment,moment);
        elsif p_action->>'method'='PATCH' then
            update public.notes set body=p_action->>'body',episode_number=(p_action->>'episode_number')::int,
                position_seconds=(p_action->>'position_seconds')::int
              where owner_id=actor and entry_id=eid and id=target and version=expected;
        elsif p_action->>'method'='DELETE' then
            delete from public.notes where owner_id=actor and entry_id=eid and id=target and version=expected;
        else raise exception 'Invalid note operation' using errcode='22023';
        end if;
        if not found then raise exception 'Note changed' using errcode='PJ409'; end if;
    else raise exception 'Invalid action kind' using errcode='22023';
    end case;
    insert into app_private.shelf_actions(owner_id,id,entry_id,fingerprint)
        values(actor,op,eid,fingerprint);
    return public.read_shelf_changes(p_since);
end;
$$;
revoke all on function public.apply_shelf_action(jsonb,bigint) from public,anon,authenticated;
grant execute on function public.apply_shelf_action(jsonb,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
