import assert from "node:assert/strict";
import test from "node:test";

import nextConfig from "../next.config.mjs";


test("uses local service defaults outside production", async () => {
  delete process.env.BACKEND_URL;
  delete process.env.AGENT_URL;
  delete process.env.BOLCHAAL_DOCKER;
  process.env.NODE_ENV = "development";
  process.env.NEXT_PUBLIC_API_URL = "https://should-not-be-used.example";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites.find(route => route.source === "/api/health").destination, "http://127.0.0.1:8000/health");
  assert.equal(rewrites.find(route => route.source === "/agent-health").destination, "http://127.0.0.1:8001/health");
  assert.equal(rewrites.find(route => route.source === "/api/:path*").destination, "http://127.0.0.1:8000/api/:path*");
  assert.equal(rewrites.find(route => route.source === "/agent/:path*").destination, "http://127.0.0.1:8001/agent/:path*");
});

test("uses the active Render backend and agent in hosted production", async () => {
  process.env.BACKEND_URL = "https://old-backend.onrender.com";
  process.env.AGENT_URL = "https://old-agent.onrender.com";
  delete process.env.BOLCHAAL_DOCKER;
  process.env.NODE_ENV = "production";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites.find(route => route.source === "/api/health").destination, "https://bolchaal-backend-zzvp.onrender.com/health");
  assert.equal(rewrites.find(route => route.source === "/agent-health").destination, "https://bolchaal-agent.onrender.com/health");
  assert.equal(rewrites.find(route => route.source === "/api/:path*").destination, "https://bolchaal-backend-zzvp.onrender.com/api/:path*");
  assert.equal(rewrites.find(route => route.source === "/agent/:path*").destination, "https://bolchaal-agent.onrender.com/agent/:path*");
});

test("uses configured service URLs in Docker production mode", async () => {
  process.env.NODE_ENV = "production";
  process.env.BOLCHAAL_DOCKER = "1";
  process.env.BACKEND_URL = "https://docker-backend.onrender.com";
  process.env.AGENT_URL = "https://docker-agent.onrender.com";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites.find(route => route.source === "/api/health").destination, "https://docker-backend.onrender.com/health");
  assert.equal(rewrites.find(route => route.source === "/agent-health").destination, "https://docker-agent.onrender.com/health");
});

test("rewrites API paths to the configured server-only backend", async () => {
  process.env.NODE_ENV = "development";
  delete process.env.BOLCHAAL_DOCKER;
  process.env.BACKEND_URL = "https://api.example.com/";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites.find(route => route.source === "/api/:path*").destination, "https://api.example.com/api/:path*");
  assert.equal(rewrites.find(route => route.source === "/api/health").destination, "https://api.example.com/health");
});

test("rewrites agent paths to the configured server-only agent", async () => {
  process.env.NODE_ENV = "development";
  delete process.env.BOLCHAAL_DOCKER;
  process.env.AGENT_URL = "https://agent.example.com/";

  const rewrites = await nextConfig.rewrites();

  assert.equal(rewrites.find(route => route.source === "/agent/:path*").destination, "https://agent.example.com/agent/:path*");
  assert.equal(rewrites.find(route => route.source === "/agent-health").destination, "https://agent.example.com/health");
});
