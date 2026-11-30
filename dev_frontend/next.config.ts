import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    output: "standalone",
    poweredByHeader: false,
    trailingSlash: true,
    basePath: process.env.NEXT_BASE_PATH || undefined,
    images: {
        unoptimized: true
    }
};

export default nextConfig;
