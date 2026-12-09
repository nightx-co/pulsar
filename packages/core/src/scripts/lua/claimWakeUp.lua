-- KEYS[1]: wakeup key
-- ARGV[1]: targetMs, ARGV[2]: ttlMs, ARGV[3]: nowMs
local cur = redis.call("GET", KEYS[1])
if cur then
    local curMs = tonumber(cur)
    if curMs > tonumber(ARGV[3]) and curMs <= tonumber(ARGV[1]) then
        return 0
    end
end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
return 1