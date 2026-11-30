/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Keep local Windows builds deterministic on low-memory developer machines.
  experimental: { cpus: 1, webpackBuildWorker: false },
  async rewrites() {
    const isProduction = process.env.NODE_ENV === "production";
    const useHostedDefaults = isProduction && process.env.BOLCHAAL_DOCKER !== "1";
    // Preserve the hosted production URLs on Vercel. Docker builds explicitly
    // opt in to configurable service URLs for the reviewer and full-local modes.
    const backendUrl = (
      useHostedDefaults ? "https://bolchaal-backend-zzvp.onrender.com" : (process.env.BACKEND_URL || "http://127.0.0.1:8000")
    ).replace(/\/$/, "");
    const agentUrl = (
      useHostedDefaults ? "https://bolchaal-agent.onrender.com" : (process.env.AGENT_URL || "http://127.0.0.1:8001")
    ).replace(/\/$/, "");
    return [
      // Keep these exact health routes ahead of the API catch-all rewrites.
      { source: "/api/health", destination: `${backendUrl}/health` },
      { source: "/agent-health", destination: `${agentUrl}/health` },
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      { source: "/agent/:path*", destination: `${agentUrl}/agent/:path*` },
    ];
  },
};

export default nextConfig;

