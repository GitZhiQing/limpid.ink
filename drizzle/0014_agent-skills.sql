-- Read-only Agent Skills keys. The plaintext key is returned once when created; only its digest and a
-- masked hint for the management list are stored.
CREATE TABLE `agent_keys` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `hint` text NOT NULL,
  `hash` text NOT NULL UNIQUE,
  `created_at` integer NOT NULL
);
