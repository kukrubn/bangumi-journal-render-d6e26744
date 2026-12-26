begin;
-- The public API still speaks the v2 backup format. The canonical data no
-- longer shares the settings row. Only owner-scoped RPCs can change it.
lock table public.user_settings in share row exclusive mode;

create table app_private.reading_books (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  document jsonb not null,
  primary key(owner_id,id),
  check ((document->>'id')::uuid=id and document ?& array['id','title','kind','revision','updatedAt']),
  check (document->>'kind' in ('novel','manga') and length(document->>'title') between 1 and 300),
  check (not (document ?| array['notes','events']) and document#>'{extra,volumes}' is null)
);
create unique index reading_source on app_private.reading_books(owner_id, ((document->>'bangumiId')::integer))
  where document->>'bangumiId' is not null;
create table app_private.reading_notes (
  owner_id uuid not null, book_id uuid not null, id uuid not null,
  position integer not null, data jsonb not null,
  primary key(owner_id,book_id,id),
  foreign key(owner_id,book_id) references app_private.reading_books(owner_id,id) on delete cascade,
  check ((data->>'id')::uuid=id)
);
create table app_private.reading_volumes (
  owner_id uuid not null, book_id uuid not null, id uuid not null,
  position integer not null, data jsonb not null,
  primary key(owner_id,book_id,id),
  foreign key(owner_id,book_id) references app_private.reading_books(owner_id,id) on delete cascade,
  check ((data->>'id')::uuid=id)
);
create table app_private.reading_days (
  owner_id uuid not null, book_id uuid not null, day date not null,
  position integer not null, data jsonb not null,
  primary key(owner_id,book_id,day),
  foreign key(owner_id,book_id) references app_private.reading_books(owner_id,id) on delete cascade,
  check ((data->>'day')::date=day)
);
-- Receipts survive a later edit and even a book deletion, so a delayed
-- duplicate create cannot resurrect that book.
create table app_private.reading_receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null, fingerprint bytea not null, primary key(owner_id,id)
);
do $$
declare t regclass;
begin
  foreach t in array array['app_private.reading_books'::regclass,'app_private.reading_days'::regclass,
      'app_private.reading_notes'::regclass,'app_private.reading_volumes'::regclass,
      'app_private.reading_receipts'::regclass] loop
    execute format('alter table %s enable row level security',t);
    execute format('revoke all on %s from public,anon,authenticated',t);
    if t <> 'app_private.reading_receipts'::regclass then
      execute format('grant select on %s to authenticated',t);
      execute format('create policy owner_read on %s for select to authenticated
        using ((select public.is_app_owner()) and owner_id=(select auth.uid()))',t);
    end if;
  end loop;
end;
$$;

create trigger shelf_insert after insert on app_private.reading_books referencing new table as changed_rows
  for each statement execute function app_private.mark_shelf_changes('books','id');
create trigger shelf_update after update on app_private.reading_books referencing new table as changed_rows old table as old_rows
  for each statement execute function app_private.mark_shelf_changes('books','id');
create trigger shelf_delete after delete on app_private.reading_books referencing old table as changed_rows
  for each statement execute function app_private.mark_shelf_changes('books','id');

-- This private helper has no app-role grant. Only write a child row when
-- the data or its relative position actually changed.
create function app_private.store_reading(who uuid, value jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare book uuid:=(value->>'id')::uuid;
begin
  if jsonb_typeof(value->'notes') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array'
    or jsonb_array_length(value->'notes')>1000 or jsonb_array_length(value->'events')>20000
    or jsonb_array_length(value#>'{extra,volumes}')>3000
    or (value->>'revision')::uuid is null then
    raise exception 'Invalid reading document' using errcode='22023';
  end if;
  insert into app_private.reading_books(owner_id,id,document)
    values(who,book,(value-'notes'-'events')#-'{extra,volumes}')
    on conflict(owner_id,id) do update set document=excluded.document;
  delete from app_private.reading_notes x where x.owner_id=who and x.book_id=book
    and not exists (select from jsonb_array_elements(value->'notes') as v where (v->>'id')::uuid=x.id);
  insert into app_private.reading_notes as x(owner_id,book_id,id,position,data)
    select who,book,(v->>'id')::uuid,ord,v
      from jsonb_array_elements(value->'notes') with ordinality as a(v,ord)
    on conflict(owner_id,book_id,id) do update set data=excluded.data,position=excluded.position
    where (x.data,x.position) is distinct from (excluded.data,excluded.position);
  delete from app_private.reading_volumes x where x.owner_id=who and x.book_id=book
    and not exists (select from jsonb_array_elements(value#>'{extra,volumes}') as v where (v->>'id')::uuid=x.id);
  insert into app_private.reading_volumes as x(owner_id,book_id,id,position,data)
    select who,book,(v->>'id')::uuid,ord,v
      from jsonb_array_elements(value#>'{extra,volumes}') with ordinality as a(v,ord)
    on conflict(owner_id,book_id,id) do update set data=excluded.data,position=excluded.position
    where (x.data,x.position) is distinct from (excluded.data,excluded.position);
  delete from app_private.reading_days x where x.owner_id=who and x.book_id=book
    and not exists (select from jsonb_array_elements(value->'events') as v where (v->>'day')::date=x.day);
  insert into app_private.reading_days as x(owner_id,book_id,day,position,data)
    select who,book,(v->>'day')::date,ord,v
      from jsonb_array_elements(value->'events') with ordinality as a(v,ord)
    on conflict(owner_id,book_id,day) do update set data=excluded.data,position=excluded.position
    where (x.data,x.position) is distinct from (excluded.data,excluded.position);
end;
$$;
revoke all on function app_private.store_reading(uuid,jsonb) from public,anon,authenticated;

-- Reconstruct a title from independent child collections. No user argument
-- is accepted by public functions. A deleted title yields a JSON tombstone.
create function public.reading_book(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select b.document || jsonb_build_object(
      'notes',coalesce((select jsonb_agg(n.data order by n.position,n.id)
        from app_private.reading_notes n where n.owner_id=b.owner_id and n.book_id=b.id),'[]'),
      'events',coalesce((select jsonb_agg(d.data order by d.position,d.day)
        from app_private.reading_days d where d.owner_id=b.owner_id and d.book_id=b.id),'[]'))
    || case when b.document?'extra' then jsonb_build_object('extra',
      (b.document->'extra') || jsonb_build_object('volumes',coalesce((select jsonb_agg(v.data order by v.position,v.id)
        from app_private.reading_volumes v where v.owner_id=b.owner_id and v.book_id=b.id),'[]')))
      else '{}'::jsonb end
  from app_private.reading_books b where b.owner_id=auth.uid() and b.id=p_id;
$$;
create function public.reading_organizer() returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when items.rows is null then s.organizer
      else coalesce(s.organizer,'{"series":[],"reminders":{"muted":[],"read":[],"quiet":null,"threshold":5}}'::jsonb)
        || jsonb_build_object('books',items.rows) end
  from public.user_settings s cross join lateral (
    select jsonb_agg(public.reading_book(b.id) order by b.document->>'updatedAt' desc,b.id) as rows
    from app_private.reading_books b where b.owner_id=s.owner_id
  ) items where s.owner_id=auth.uid();
$$;
revoke all on function public.reading_book(uuid),public.reading_organizer() from public,anon;
grant execute on function public.reading_book(uuid),public.reading_organizer() to authenticated;

-- Split v1.4 books atomically. Abort the entire migration on an invalid
-- row, duplicate identifier, or missing child. Never touch non-reading rows.
do $$
declare r record;
begin
  for r in select s.owner_id,b from public.user_settings s
      cross join lateral jsonb_array_elements(s.organizer->'books') b loop
    if exists(select from app_private.reading_books where owner_id=r.owner_id and id=(r.b->>'id')::uuid) then
      raise exception 'Duplicate reading identifier';
    end if;
    perform app_private.store_reading(r.owner_id,r.b);
  end loop;
  update public.user_settings set organizer=organizer-'books' where organizer?'books';
end;
$$;
alter table public.user_settings add constraint books_stored_separately check(not (organizer?'books'));

create function public.write_reading_action(p_action jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  book uuid:=(p_action->>'entryId')::uuid;
  request_id uuid:=(p_action->>'id')::uuid;
  expected uuid:=(p_action->>'expected')::uuid;
  incoming jsonb:=nullif(p_action->'book','null');
  diff jsonb:=p_action->'noteChange';
  prev jsonb;
  prior jsonb;
  replacement jsonb;
  note_id uuid;
  digest bytea:=sha256(convert_to(p_action::text,'UTF8'));
  receipt bytea;
begin
  if actor is null or not public.is_app_owner() then raise insufficient_privilege; end if;
  if book is null or request_id is null or p_action->>'kind' is distinct from 'reading'
     or p_action->>'at' is null or not p_action?'book' then
    raise exception 'Invalid reading action' using errcode='22023';
  end if;
  -- Always take the owner lock before looking up the book, including for
  -- creates, competing deletions and restores.
  perform pg_advisory_xact_lock(hashtextextended('reading/'||actor::text,0));
  select fingerprint into receipt from app_private.reading_receipts
    where owner_id=actor and id=request_id;
  if found then
    if receipt<>digest then raise exception 'Changed replay' using errcode='PJ409'; end if;
    return true;
  end if;
  select document into prev from app_private.reading_books where owner_id=actor and id=book for update;
  if prev->>'revision'=request_id::text then return true; end if;
  if diff is not null then
    prior:=nullif(diff->'before','null');
    replacement:=nullif(diff->'after','null');
    note_id:=coalesce(prior->>'id',replacement->>'id')::uuid;
    if prev is null or expected is null or note_id is null or
       (select data from app_private.reading_notes where owner_id=actor and book_id=book and id=note_id)
            is distinct from prior then
      raise exception 'Reading note conflict' using errcode='PJ409';
    end if;
    if replacement is null then
      delete from app_private.reading_notes where owner_id=actor and book_id=book and id=note_id;
    else
      if prior is null and (select count(*) from app_private.reading_notes where owner_id=actor and book_id=book)>=1000 then
        raise exception 'Too many notes' using errcode='22023';
      end if;
      insert into app_private.reading_notes(owner_id,book_id,id,position,data)
       select actor,book,note_id,coalesce(min(position),1)-1,replacement
        from app_private.reading_notes where owner_id=actor and book_id=book
       on conflict(owner_id,book_id,id) do update set data=excluded.data,position=excluded.position;
    end if;
    -- If this note was rebased, subsequent full-book edits queued against
    -- the unreconciled local draft must NOT match the merged revision.
    update app_private.reading_books
      set document=document||jsonb_build_object('revision',
        case when expected=(prev->>'revision')::uuid then request_id else gen_random_uuid() end,
        'updatedAt',p_action->>'at')
      where owner_id=actor and id=book;
  elsif expected is distinct from (prev->>'revision')::uuid then
    raise exception 'Reading version conflict' using errcode='PJ409';
  elsif incoming is null then
    if expected is null then raise exception 'Missing version' using errcode='22023'; end if;
    delete from app_private.reading_books where owner_id=actor and id=book;
  else
    if (incoming->>'id')::uuid is distinct from book or (incoming->>'revision')::uuid is distinct from request_id
       or incoming->>'updatedAt' is distinct from p_action->>'at'
       or (prev is not null and incoming->>'kind' is distinct from prev->>'kind') then
      raise exception 'Invalid book identity' using errcode='22023';
    end if;
    if prev is null then
      if (select count(*) from app_private.reading_books where owner_id=actor)>=3000 then
        raise exception 'Too many books' using errcode='22023';
      end if;
      insert into public.user_settings(owner_id,organizer)
        values(actor,'{"series":[],"reminders":{"muted":[],"read":[],"quiet":null,"threshold":5}}')
        on conflict(owner_id) do nothing;
    elsif prev?'extra' and not incoming?'extra' then
      incoming:=incoming||jsonb_build_object('extra',public.reading_book(book)->'extra');
    end if;
    perform app_private.store_reading(actor,incoming);
  end if;
  insert into app_private.reading_receipts values(actor,request_id,digest);
  return true;
end;
$$;
revoke all on function public.write_reading_action(jsonb) from public,anon;
grant execute on function public.write_reading_action(jsonb) to authenticated;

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
            'organizer',public.reading_organizer(),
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
        when 'books' then
            select jsonb_object_agg(i,public.reading_book(i)) into part from unnest(changed.ids) i;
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

create or replace function public.backup_snapshot() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
    snapshot jsonb;
    actor uuid := auth.uid();
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    select jsonb_build_object(
        'user_settings', coalesce((select jsonb_agg((to_jsonb(r)-'owner_id')||jsonb_build_object('organizer',public.reading_organizer())) from public.user_settings r where owner_id=actor),'[]'),
        'library_entries',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.library_entries r where owner_id=actor),'[]'),
        'personal_tags', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.personal_tags r where owner_id=actor),'[]'),
        'episode_schedule', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.episode_schedule r where owner_id=actor),'[]'),
        'notes', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.notes r where owner_id=actor),'[]'),
        'watch_links', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.watch_links r where owner_id=actor),'[]'),
        'watch_events', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by id) from public.watch_events r where owner_id=actor),'[]'),
        'entry_tags', coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by entry_id,tag_id) from public.entry_tags r where owner_id=actor),'[]')
    ) into snapshot;
    return jsonb_build_object('tables',snapshot,'revision',md5(snapshot::text));
end;
$$;

-- Restoring books uses the same owner lock and snapshot as the other tables.
-- This helper has its own revision check even if called directly.
create function public.restore_reading_books(p_rows jsonb,p_revision text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); item jsonb;
begin
    if actor is null or not public.is_app_owner() then raise insufficient_privilege; end if;
    perform pg_advisory_xact_lock(hashtextextended('reading/'||actor::text,0));
    if public.backup_snapshot()->>'revision' is distinct from p_revision then
      raise exception 'Stale backup' using errcode='40001';
    end if;
    if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>3000
      or (select count(distinct (v->>'id')::uuid) from jsonb_array_elements(p_rows) v)<>jsonb_array_length(p_rows) then
      raise exception 'Invalid reading rows' using errcode='22023';
    end if;
    delete from app_private.reading_books where owner_id=actor;
    if jsonb_array_length(p_rows)>0 then
      insert into public.user_settings(owner_id) values(actor) on conflict(owner_id) do nothing;
    end if;
    for item in select * from jsonb_array_elements(p_rows) loop
      perform app_private.store_reading(actor,item);
    end loop;
end;
$$;
revoke all on function public.restore_reading_books(jsonb,text) from public,anon;
grant execute on function public.restore_reading_books(jsonb,text) to authenticated;

create or replace function public.restore_backup(p_changes jsonb, p_revision text) returns integer
language plpgsql volatile security invoker set search_path = '' as $$
declare
    actor uuid := auth.uid();
    target text;
    dataset jsonb;
    columns_to_update text;
    conflict_clause text;
    count_table integer;
    count_total integer := 0;
begin
    if not public.is_app_owner() then raise insufficient_privilege; end if;
    perform pg_advisory_xact_lock(hashtextextended('reading/'||actor::text,0));
    lock table public.library_entries, public.user_settings, public.personal_tags, public.episode_schedule,
        public.notes, public.watch_links, public.entry_tags, public.watch_events in share row exclusive mode;
    if public.backup_snapshot()->>'revision' is distinct from p_revision then
        raise exception 'Backup preview is stale' using errcode='40001';
    end if;
    if p_changes#>'{user_settings,0,organizer,books}' is not null then
        perform public.restore_reading_books(p_changes#>'{user_settings,0,organizer,books}',p_revision);
        p_changes:=p_changes#-'{user_settings,0,organizer,books}';
    end if;
    foreach target in array array['user_settings','library_entries','personal_tags','episode_schedule','notes','watch_links','entry_tags','watch_events'] loop
        -- Older restore callers may omit the new table entirely.
        if target = 'watch_events' and not (p_changes ? target) then continue; end if;
        dataset := p_changes->target;
        if jsonb_typeof(dataset) is distinct from 'array' then raise exception 'Invalid restore table %',target using errcode='22023'; end if;
        if jsonb_array_length(dataset)=0 then continue; end if;
        if target = 'entry_tags' then
            conflict_clause := 'on conflict (owner_id,entry_id,tag_id) do nothing';
        else
            -- All identifiers derive from the fixed table list and the local catalog.
            select string_agg(format('%1$I=excluded.%1$I',attname),',' order by attnum)
                into columns_to_update from pg_catalog.pg_attribute
                where attrelid=format('public.%I',target)::regclass and attnum>0 and not attisdropped
                  and attname not in ('owner_id','id','entry_id','created_at','updated_at','version')
                  and ((p_changes ? 'watch_events') or attname not in ('duration_seconds','average_duration_seconds'));
            conflict_clause := format('on conflict (%s) do update set %s',
                case when target='user_settings' then 'owner_id' else 'owner_id,id' end,columns_to_update);
        end if;
        execute format(
            'insert into public.%1$I select rowdata.* from jsonb_array_elements($1) as src(item)
             cross join lateral jsonb_populate_record(null::public.%1$I,src.item || jsonb_build_object(''owner_id'',$2)) rowdata %2$s',
            target, conflict_clause) using dataset,actor;
        get diagnostics count_table=row_count;
        count_total := count_total+count_table;
    end loop;
    return count_total;
end;
$$;
revoke all on function public.backup_snapshot(), public.restore_backup(jsonb,text) from public,anon,authenticated;
grant execute on function public.backup_snapshot(), public.restore_backup(jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
