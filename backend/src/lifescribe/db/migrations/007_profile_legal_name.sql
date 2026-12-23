-- Add optional full legal name field to people for Archive Subject Profile.
ALTER TABLE people ADD COLUMN legal_name TEXT NOT NULL DEFAULT '';
