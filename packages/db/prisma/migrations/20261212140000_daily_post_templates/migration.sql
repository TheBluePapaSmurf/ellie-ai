-- Daily Drops now rotate through the seven post templates (user decision 2026-12-08).
-- Schedules on the previous templates get all seven; the user can narrow the list in Settings.
-- Past entries keep their template id as history.
UPDATE "daily_schedules"
SET "templates" = ARRAY['verhaal', 'meme', 'persoon_vraag', 'whatsapp', 'what_do_you_mean', 'probleem_oplossing', 'slechte_goede_rij']::TEXT[]
WHERE NOT ("templates" && ARRAY['verhaal', 'meme', 'persoon_vraag', 'whatsapp', 'what_do_you_mean', 'probleem_oplossing', 'slechte_goede_rij']::TEXT[]);
