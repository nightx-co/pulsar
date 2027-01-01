CREATE OR REPLACE FUNCTION pulsar.set_meta_hash_trigger()
RETURNS TRIGGER AS $$
BEGIN
    NEW.hash := pulsar.generate_sha256(NEW.configurations::TEXT);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;