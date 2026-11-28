/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Keep local Windows builds deterministic on low-memory developer machines.
  experimental: { cpus: 1, webpackBuildWorker: false },
  async rewrites() {
    const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(
      /\/$/,
      "",
    );
    const agentUrl = (process.env.AGENT_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      { source: "/agent/:path*", destination: `${agentUrl}/agent/:path*` },
    ];
  },
};

export default nextConfig;

