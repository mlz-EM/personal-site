-- Existing databases created before session IP capture. Apply once.
ALTER TABLE visitor_recent_visits ADD COLUMN client_ip TEXT;
