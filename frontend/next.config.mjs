/** @type {import('next').NextConfig} */
const nextConfig = {
  // Never let `next build` overwrite a running `next dev` server's manifests.
  // Both commands otherwise share `.next`, which can produce missing React
  // Client Manifest modules and intermittent webpack runtime failures.
  distDir:
    process.env.NEXT_DIST_DIR ||
    (process.env.NODE_ENV === "production" ? ".next-build" : ".next"),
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

