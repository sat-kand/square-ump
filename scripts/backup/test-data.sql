-- Made-up data for test.sh.
insert into associations (id, name, config) values ('tst', 'Hillside Cricket Association', '{"logo":"a1.webp"}');
insert into storage.objects (bucket_id, name) values ('association-logos', 'tst/a1.webp'), ('association-logos', 'tst/an odd; name.webp');
insert into people (email, first_name, last_name, name, phone) values
  ('sam@example.com', 'Sam', 'Taylor', 'Sam Taylor', '0400 000 001'), ('zoe@example.com', 'Zoë', 'O''Neil', 'Zoë O''Neil', null);
insert into memberships (association_id, email, pid, active, approved) values ('tst', 'sam@example.com', 'p1', true, true), ('tst', 'zoe@example.com', 'p2', true, true);
insert into rounds (association_id, id, title, start_date, end_date, published) values ('tst', 'r1', 'Round 1', '2026-10-03', '2026-10-04', true);
insert into games (association_id, id, round_id, grade, home_name, away_name) select 'tst', 'g' || n, 'r1', 'A Grade', 'North', 'South' from generate_series(1, 20) n;
insert into appointments (association_id, game_id, date, slot_index, pid, name, status)
  select 'tst', 'g' || n, '2026-10-03', s, 'p' || (s + 1), 'Someone', 'published' from generate_series(1, 20) n, generate_series(0, 1) s;
