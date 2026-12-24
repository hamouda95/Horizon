-- Copie de la migration appliquée ; archive hors du répertoire CLI.
alter table public.subcategories add column active boolean not null default true;