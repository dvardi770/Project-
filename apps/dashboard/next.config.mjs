/** @type {import('next').NextConfig} */
const nextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@jewelry/db', '@jewelry/platforms', '@jewelry/shared'],
  // Prisma loads a native query engine and rhino3dm (the CAD reader) a WebAssembly file; leave both
  // to Node's own resolution.
  serverExternalPackages: ['@prisma/client', 'rhino3dm'],
  poweredByHeader: false,
};

export default nextConfig;
