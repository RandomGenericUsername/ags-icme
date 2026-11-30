#!/usr/bin/env node
// The mapping-show cache key + TTL cache (REQ-013 open-path regression).
//
// Run from the repo root: node tests/show-cache.mjs

import { MemoryShowCache, SHOW_CACHE_TTL_MS, showCacheKey } from "../lib/workbench/show-cache.ts";

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures += 1;
    console.error(`FAIL ${name}\n  expected: ${e}\n  actual:   ${a}`);
  } else {
    console.log(`ok ${name}`);
  }
}

const base = {
  iconsYaml: "/tmp/icons.yaml",
  templateRoot: "/tmp/templates",
  iconsMtime: 10,
  defaultsMtime: 20,
};
const key = showCacheKey(base);
check("the key is stable", showCacheKey({ ...base }), key);
check("an icons mtime change misses", showCacheKey({ ...base, iconsMtime: 11 }) !== key, true);
check("a defaults mtime change misses", showCacheKey({ ...base, defaultsMtime: 21 }) !== key, true);
check("a target change misses", showCacheKey({ ...base, templateRoot: "/other" }) !== key, true);

const cache = new MemoryShowCache();
cache.set(key, ["show"], 1000);
check("a hit within the ttl", cache.get(key, 1000 + SHOW_CACHE_TTL_MS - 1), ["show"]);
check("an expired entry misses", cache.get(key, 1000 + SHOW_CACHE_TTL_MS + 1), null);
cache.set(key, ["show"], 1000);
check("another key misses", cache.get("other", 1000), null);
cache.clear();
check("clear empties the cache", cache.get(key, 1000), null);

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nshow cache cases agree");
