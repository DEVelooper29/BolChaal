import assert from "node:assert/strict";
import test from "node:test";

import nextConfig from "../next.config.mjs";


test("rewrites API paths to the default FastAPI backend", async () => {
  delete process.env.BACKEND_URL;
  process.env.NEXT_PUBLIC_API_URL = "https://should-not-be-used.example";

  const rewrites = await nextConfig.rewrites();

  assert.deepEqual(rewrites, [
    {
      source: "/api/:path*",
      destination: "http://127.0.0.1:8000/api/:path*",
    },
  ]);
});


test("rewrites API paths to the configured server-only backend", async () => {
  process.env.BACKEND_URL = "https://api.example.com/";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites[0].source, "/api/:path*");
  assert.equal(rewrites[0].destination, "https://api.example.com/api/:path*");
});
