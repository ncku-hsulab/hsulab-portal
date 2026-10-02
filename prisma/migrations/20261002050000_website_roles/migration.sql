-- App permissions are assigned explicitly, never inherited from a Portal admin.
INSERT INTO "Role" ("id", "key", "label") VALUES
  ('94ca380f-9f11-4761-8d8a-92e697ea9c2d', 'website:member', 'Website member'),
  ('e9a78390-96c1-48f7-a245-4e690397a39c', 'website:editor', 'Website editor'),
  ('a3a9eddd-2199-475b-a7c4-eab452291978', 'website:admin', 'Website administrator')
ON CONFLICT ("key") DO NOTHING;
